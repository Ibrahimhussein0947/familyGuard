import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { isoDate, localDate, minutesFromNow } from '../common/time';
import { CommandsService } from '../commands/commands.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SafetyService } from '../safety/safety.service';
import { AppIconsDto, AppsBatchDto, TimeDecisionDto, TimeRequestDto, DataBatchDto, UsageBatchDto } from './screen-time.dto';

const MAX_RANGE_DAYS = 62;

/** PNG signature, then the width and height in its first header. */
function isSmallPng(b: Buffer): boolean {
  if (b.length < 24 || b.readUInt32BE(0) !== 0x89504e47 || b.readUInt32BE(4) !== 0x0d0a1a0a) return false;
  const w = b.readUInt32BE(16), h = b.readUInt32BE(20);
  return w > 0 && h > 0 && w <= 128 && h <= 128;
}

@Injectable()
export class ScreenTimeService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly commands: CommandsService,
    private readonly notifications: NotificationsService, private readonly audit: AuditService,
    private readonly safety: SafetyService,
  ) {}

  // ───────── device: usage ingest ─────────

  /**
   * Idempotent batch upsert. Daily totals only grow, so GREATEST() makes out-of-order or repeated
   * uploads safe. Duplicate (date, package) rows inside one batch are merged first.
   */
  async ingestUsage(deviceId: string, dto: UsageBatchDto) {
    const tomorrow = new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 10);
    const merged = new Map<string, { date: string; pkg: string; ms: number; launches: number }>();
    for (const e of dto.entries) {
      if (Number.isNaN(Date.parse(e.date))) throw new BadRequestException(`Invalid date ${e.date}`);
      if (e.date > tomorrow) throw new BadRequestException(`Date ${e.date} is in the future`);
      const k = `${e.date}|${e.packageName}`;
      const cur = merged.get(k);
      merged.set(k, { date: e.date, pkg: e.packageName, ms: Math.max(cur?.ms ?? 0, e.foregroundMs), launches: Math.max(cur?.launches ?? 0, e.launchCount) });
    }
    const rows = [...merged.values()];
    await this.prisma.$executeRaw`
      INSERT INTO application_usage (device_id, usage_date, package_name, foreground_ms, launch_count, updated_at)
      SELECT ${deviceId}::uuid, t.d, t.p, t.f, t.l, now()
      FROM unnest(${rows.map((r) => r.date)}::date[], ${rows.map((r) => r.pkg)}::text[], ${rows.map((r) => String(r.ms))}::bigint[], ${rows.map((r) => r.launches)}::int[]) AS t(d, p, f, l)
      ON CONFLICT (device_id, usage_date, package_name) DO UPDATE SET
        foreground_ms = GREATEST(application_usage.foreground_ms, EXCLUDED.foreground_ms),
        launch_count = GREATEST(application_usage.launch_count, EXCLUDED.launch_count),
        updated_at = now()`;
    const now = new Date();
    const dev = await this.prisma.device.update({ where: { id: deviceId }, data: { lastSyncAt: now, lastSeenAt: now }, select: { id: true, childId: true } });
    await this.safety.onUsage(dev).catch(() => undefined); // an alert problem must never fail a usage upload
    return { accepted: rows.length, syncedAt: now.toISOString() };
  }

  async ingestData(deviceId: string, dto: DataBatchDto) {
    const tomorrow = new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 10);
    const merged = new Map<string, { date: string; pkg: string; bytes: number }>();
    for (const e of dto.entries) {
      if (Number.isNaN(Date.parse(e.date)) || e.date > tomorrow) throw new BadRequestException(`Invalid date ${e.date}`);
      const k = `${e.date}|${e.packageName}`;
      merged.set(k, { date: e.date, pkg: e.packageName, bytes: Math.max(merged.get(k)?.bytes ?? 0, e.bytes) });
    }
    const rows = [...merged.values()];
    await this.prisma.$executeRaw`
      INSERT INTO app_data_usage (device_id, usage_date, package_name, bytes)
      SELECT ${deviceId}::uuid, t.d, t.p, t.b
      FROM unnest(${rows.map((r) => r.date)}::date[], ${rows.map((r) => r.pkg)}::text[], ${rows.map((r) => String(r.bytes))}::bigint[]) AS t(d, p, b)
      ON CONFLICT (device_id, usage_date, package_name) DO UPDATE SET bytes = GREATEST(app_data_usage.bytes, EXCLUDED.bytes)`;
    return { accepted: rows.length };
  }

  /** Mobile data per app over a date range, across the child's phones. */
  async dataSummary(userId: string, childId: string, from: string, to: string) {
    await this.access.child(userId, childId);
    const { f, t } = this.range(from, to);
    const [byApp, installed] = await Promise.all([
      this.prisma.appDataUsage.groupBy({ by: ['packageName'], where: { device: { childId }, usageDate: { gte: f, lte: t } }, _sum: { bytes: true }, orderBy: { _sum: { bytes: 'desc' } } }),
      this.prisma.installedApplication.findMany({ where: { device: { childId } }, select: { packageName: true, label: true } }),
    ]);
    const labels = new Map(installed.map((a) => [a.packageName, a.label]));
    const apps = byApp.map((a) => ({ packageName: a.packageName, label: labels.get(a.packageName) ?? null, bytes: Number(a._sum.bytes ?? 0n) }));
    return { totalBytes: apps.reduce((sum, a) => sum + a.bytes, 0), apps: apps.slice(0, 50) };
  }

  async syncApps(deviceId: string, dto: AppsBatchDto) {
    const cats = new Map((await this.prisma.appCategory.findMany()).map((c) => [c.key, c.id]));
    const now = new Date();
    const known = new Set((await this.prisma.installedApplication.findMany({ where: { deviceId }, select: { packageName: true } })).map((a) => a.packageName));
    await this.prisma.$transaction(
      dto.apps.map((a) => this.prisma.installedApplication.upsert({
        where: { deviceId_packageName: { deviceId, packageName: a.packageName } },
        create: { deviceId, packageName: a.packageName, label: a.label, categoryId: (a.categoryKey && cats.get(a.categoryKey)) || null, isSystem: a.isSystem ?? false, iconHash: a.iconHash, held: a.held ?? false },
        update: { label: a.label, iconHash: a.iconHash, held: a.held ?? false, lastSeenAt: now, uninstalledAt: null, ...(a.categoryKey && cats.get(a.categoryKey) ? { categoryId: cats.get(a.categoryKey) } : {}) },
      })),
    );
    // anything not in the list is no longer installed
    await this.prisma.installedApplication.updateMany({
      where: { deviceId, uninstalledAt: null, packageName: { notIn: dto.apps.map((a) => a.packageName) } }, data: { uninstalledAt: now },
    });
    const dev = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, select: { id: true, childId: true } });
    const fresh = dto.apps.filter((a) => !known.has(a.packageName)).map((a) => ({ packageName: a.packageName, label: a.label, categoryKey: a.categoryKey ?? null, isSystem: a.isSystem ?? false }));
    // the very first sync is a baseline (everything is "new"), not a safety event
    await this.safety.onAppsSynced(dev, fresh, known.size === 0).catch(() => undefined);
    // which of these pictures the server does not have yet, so the phone sends only those
    const hashes = [...new Set(dto.apps.flatMap((a) => (a.iconHash ? [a.iconHash] : [])))];
    const have = new Set((await this.prisma.appIcon.findMany({ where: { hash: { in: hashes } }, select: { hash: true } })).map((i) => i.hash));
    return { accepted: dto.apps.length, missingIcons: hashes.filter((h) => !have.has(h)) };
  }

  /** Only pictures of apps this phone has listed are kept; the hash is worked out here, never taken from the phone. */
  async saveIcons(deviceId: string, dto: AppIconsDto) {
    const icons = dto.icons.map((i) => Buffer.from(i.png, 'base64')).map((png) => ({ png, hash: createHash('sha256').update(png).digest('hex') }));
    if (icons.some((i) => !isSmallPng(i.png))) throw new BadRequestException('Icons must be PNG pictures of at most 128 by 128 pixels');
    const listed = new Set((await this.prisma.installedApplication.findMany({ where: { deviceId, iconHash: { in: icons.map((i) => i.hash) } }, select: { iconHash: true } })).map((a) => a.iconHash));
    const rows = icons.filter((i) => listed.has(i.hash));
    await this.prisma.appIcon.createMany({ data: rows, skipDuplicates: true });
    return { saved: rows.length };
  }

  /** The icons of the apps on this child's phones, keyed by package name. */
  async appIcons(userId: string, childId: string) {
    await this.access.child(userId, childId);
    const apps = await this.prisma.installedApplication.findMany({ where: { device: { childId }, iconHash: { not: null } }, select: { packageName: true, iconHash: true } });
    const pngs = new Map((await this.prisma.appIcon.findMany({ where: { hash: { in: apps.map((a) => a.iconHash as string) } } })).map((i) => [i.hash, Buffer.from(i.png).toString('base64')]));
    return { icons: Object.fromEntries(apps.flatMap((a) => (pngs.has(a.iconHash as string) ? [[a.packageName, pngs.get(a.iconHash as string)]] : []))) };
  }

  // ───────── parent: reading usage ─────────

  private range(from: string, to: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new BadRequestException('from and to must be YYYY-MM-DD');
    const f = new Date(`${from}T00:00:00Z`); const t = new Date(`${to}T00:00:00Z`);
    if (f > t) throw new BadRequestException('from must not be after to');
    if ((t.getTime() - f.getTime()) / 86_400_000 > MAX_RANGE_DAYS) throw new BadRequestException(`Range is limited to ${MAX_RANGE_DAYS} days`);
    return { f, t };
  }

  async usageSummary(userId: string, childId: string, from: string, to: string) {
    await this.access.child(userId, childId);
    const { f, t } = this.range(from, to);
    const where = { device: { childId }, usageDate: { gte: f, lte: t } };
    const [byDay, byApp] = await Promise.all([
      this.prisma.applicationUsage.groupBy({ by: ['usageDate'], where, _sum: { foregroundMs: true }, orderBy: { usageDate: 'asc' } }),
      this.prisma.applicationUsage.groupBy({ by: ['packageName'], where, _sum: { foregroundMs: true, launchCount: true }, orderBy: { _sum: { foregroundMs: 'desc' } }, take: 50 }),
    ]);
    const labels = await this.prisma.installedApplication.findMany({
      where: { device: { childId }, packageName: { in: byApp.map((a) => a.packageName) } }, include: { category: true },
    });
    const meta = new Map(labels.map((l) => [l.packageName, l]));
    return {
      from, to,
      days: byDay.map((d) => ({ date: isoDate(d.usageDate), totalMs: Number(d._sum.foregroundMs ?? 0n) })),
      apps: byApp.map((a) => ({
        packageName: a.packageName, label: meta.get(a.packageName)?.label ?? a.packageName, category: meta.get(a.packageName)?.category?.key ?? null,
        totalMs: Number(a._sum.foregroundMs ?? 0n), launches: a._sum.launchCount ?? 0,
      })),
    };
  }

  async installedApps(userId: string, childId: string) {
    await this.access.child(userId, childId);
    return this.prisma.installedApplication.findMany({
      where: { device: { childId }, uninstalledAt: null }, include: { category: true, device: { select: { id: true, name: true } } }, orderBy: { label: 'asc' },
    });
  }

  /** Daily report computed from raw usage and stored (idempotent per child and date). */
  async dailyReport(userId: string, childId: string, date: string) {
    const child = await this.access.child(userId, childId);
    const day = this.range(date, date).f;
    const usage = await this.prisma.applicationUsage.groupBy({ by: ['packageName'], where: { device: { childId }, usageDate: day }, _sum: { foregroundMs: true }, orderBy: { _sum: { foregroundMs: 'desc' } } });
    const [apps, limits, blocked, devices] = await Promise.all([
      this.prisma.installedApplication.findMany({ where: { device: { childId } }, include: { category: true } }),
      this.prisma.screenTimeLimit.findMany({ where: { childId, enabled: true }, include: { category: true } }),
      this.prisma.applicationRestriction.findMany({ where: { childId, state: 'BLOCKED' } }),
      this.prisma.device.findMany({ where: { childId, status: 'ACTIVE' }, select: { id: true, name: true, lastSeenAt: true, lastSyncAt: true, enforcementTier: true } }),
    ]);
    const meta = new Map(apps.map((a) => [a.packageName, a]));
    const isWeekend = [0, 6].includes(day.getUTCDay());
    const perApp = usage.map((u) => ({ packageName: u.packageName, label: meta.get(u.packageName)?.label ?? u.packageName, category: meta.get(u.packageName)?.category?.key ?? null, ms: Number(u._sum.foregroundMs ?? 0n) }));
    const totalMs = perApp.reduce((s, a) => s + a.ms, 0);
    const byCategory = new Map<string, number>();
    for (const a of perApp) byCategory.set(a.category ?? 'other', (byCategory.get(a.category ?? 'other') ?? 0) + a.ms);

    const violations: { scope: string; target: string | null; limitMinutes: number; usedMinutes: number }[] = [];
    for (const l of limits) {
      const limit = isWeekend ? l.weekendMinutes : l.weekdayMinutes;
      const used = l.scope === 'DEVICE' ? totalMs : l.scope === 'APP' ? perApp.filter((a) => a.packageName === l.packageName).reduce((s, a) => s + a.ms, 0) : byCategory.get(l.category?.key ?? '') ?? 0;
      if (used / 60_000 > limit) violations.push({ scope: l.scope, target: l.packageName ?? l.category?.key ?? null, limitMinutes: limit, usedMinutes: Math.round(used / 60_000) });
    }
    const data = {
      date, totalMs, topApp: perApp[0] ?? null, apps: perApp.slice(0, 20),
      byCategory: [...byCategory].map(([category, ms]) => ({ category, ms })), blockedApps: blocked.map((b) => b.packageName),
      limitViolations: violations, devices,
    };
    await this.prisma.dailyReport.upsert({
      where: { childId_reportDate: { childId, reportDate: day } },
      create: { childId, reportDate: day, totalMs: BigInt(totalMs), data }, update: { totalMs: BigInt(totalMs), data },
    });
    void child;
    return data;
  }

  // ───────── additional-time requests ─────────

  async createRequest(device: { id: string; childId: string; familyId: string }, dto: TimeRequestDto) {
    await this.prisma.additionalTimeRequest.updateMany({ where: { childId: device.childId, status: 'PENDING', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } });
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: device.childId } });
    const audience = dto.audience ?? 'PARENT';
    try {
      const r = await this.prisma.additionalTimeRequest.create({
        // staff are not always at their desk, so a request for them stays open longer than one for a parent
        data: { childId: device.childId, deviceId: device.id, requestedMinutes: dto.requestedMinutes, reason: dto.reason, audience, expiresAt: minutesFromNow(audience === 'SUPPORT' ? 360 : 60) },
      });
      if (audience === 'SUPPORT') {
        // No requestId: a guardian cannot decide this one, they are only told it was sent.
        await this.notifications.notifyGuardians(device.familyId, 'TIME_REQUEST', `${child.displayName} asked support for a break`,
          `${child.displayName} asked FamilyGuard support for a break${dto.reason ? `: "${dto.reason}"` : '.'} You will be told what support decides.`, { childId: child.id, kind: 'SUPPORT_REQUEST' });
      } else {
        await this.notifications.notifyGuardians(device.familyId, 'TIME_REQUEST', `${child.displayName} asked for more time`,
          `${child.displayName} requested ${dto.requestedMinutes} more minutes${dto.reason ? `: "${dto.reason}"` : '.'}`, { requestId: r.id, childId: child.id });
      }
      return r;
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException({ error: 'REQUEST_ALREADY_PENDING', message: 'A request is already waiting for your parent' });
      throw e;
    }
  }

  async listRequests(userId: string, childId: string) {
    await this.access.child(userId, childId);
    return this.prisma.additionalTimeRequest.findMany({ where: { childId, audience: 'PARENT' }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async decide(userId: string, requestId: string, dto: TimeDecisionDto) {
    const req = await this.prisma.additionalTimeRequest.findUnique({ where: { id: requestId }, include: { device: true, child: true } });
    if (!req) throw new NotFoundException('Not found');
    await this.access.child(userId, req.childId);
    if (req.audience !== 'PARENT') throw new ConflictException('This request is waiting for FamilyGuard support');
    if (req.status !== 'PENDING') throw new ConflictException(`Request is already ${req.status}`);
    if (req.expiresAt <= new Date()) {
      await this.prisma.additionalTimeRequest.update({ where: { id: requestId }, data: { status: 'EXPIRED' } });
      throw new ConflictException('Request has expired');
    }
    const now = new Date();
    const minutes = dto.approve ? dto.grantedMinutes ?? req.requestedMinutes : 0;
    const claimed = await this.prisma.additionalTimeRequest.updateMany({
      where: { id: requestId, status: 'PENDING' },
      data: { status: dto.approve ? 'APPROVED' : 'DECLINED', decidedBy: userId, decidedAt: now, grantedMinutes: minutes },
    });
    if (claimed.count !== 1) throw new ConflictException('Request was decided already');
    await this.audit.record({ actorUserId: userId, familyId: req.child.familyId, action: dto.approve ? 'TIME_REQUEST_APPROVED' : 'TIME_REQUEST_DECLINED', entity: 'additional_time_requests', entityId: requestId, metadata: { minutes } });

    let command;
    if (dto.approve) {
      const tz = await this.access.familyTimezone(req.child.familyId);
      const date = localDate(tz, now);
      await this.prisma.timeGrant.create({ data: { childId: req.childId, minutes, validDate: date, requestId, grantedBy: userId } });
      if (req.device.status === 'ACTIVE') {
        const r = await this.commands.issue({
          userId, device: req.device, type: 'UPDATE_SCREEN_TIME_LIMIT',
          payload: { kind: 'GRANT', minutes, date: isoDate(date), requestId },
        });
        command = this.commands.view(r.command);
      }
    }
    return { status: dto.approve ? 'APPROVED' : 'DECLINED', grantedMinutes: minutes, command };
  }
}
