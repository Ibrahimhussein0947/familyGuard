import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { SignalKind } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { minutesFromNow } from '../common/time';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateZoneDto, SosDto, WebUsageBatchDto } from './safety.dto';

export const LOW_BATTERY_PERCENT = 15;
const BATTERY_RECOVERED_PERCENT = 30; // hysteresis: do not re-alert while it hovers around the threshold
const ZONE_LEAVE_FACTOR = 1.2; // must be clearly outside before "left" is reported, so GPS jitter at the edge stays quiet
const MAX_USEFUL_ACCURACY_M = 200; // a fix this vague says nothing about which side of a zone edge the child is on
const MAX_ZONES_PER_CHILD = 20;
const HEAVY_MIN_MS = 3 * 3600_000;
const HEAVY_FACTOR = 2;
const HEAVY_MIN_BASELINE_DAYS = 3;
const PROTECTION_REMINDER_MINUTES = [15, 60, 240]; // minutes after protection was lost
const RANK = { NONE: 0, ADMIN: 1, LOCKED: 2 } as const;

export function distanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6_371_000; const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad; const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}

/**
 * Safety features. Design rules: nothing here reads message or page content; every alert says what was observed and
 * nothing more (no scores, no guesses); and every alert is a stored notification first, push second.
 */
@Injectable()
export class SafetyService {
  private readonly log = new Logger('Safety');
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService, private readonly notifications: NotificationsService) {}

  // ───────── last known location (shared by the find-phone screen and the offline / low-battery alerts) ─────────

  /**
   * The latest fix for a phone, but only if location may be shown at all: sharing is on, or the phone is in lost mode.
   * Otherwise `allowed` is false and nothing is returned, even if older fixes are still stored.
   */
  async lastKnown(childId: string, deviceId: string, now = new Date()) {
    const [child, dev] = await Promise.all([
      this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } }),
      this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, select: { lostModeUntil: true } }),
    ]);
    const lostMode = dev.lostModeUntil !== null && dev.lostModeUntil > now;
    if (!child.locationSharingEnabled && !lostMode) return { allowed: false, lostMode, fix: null };
    const f = await this.prisma.deviceLocation.findFirst({ where: { deviceId }, orderBy: { capturedAt: 'desc' } });
    if (!f) return { allowed: true, lostMode, fix: null };
    const zones = await this.prisma.safeZone.findMany({ where: { childId } });
    const zone = zones
      .map((z) => ({ z, d: distanceM(z.latitude, z.longitude, f.latitude, f.longitude) }))
      .filter((x) => x.d <= x.z.radiusM).sort((a, b) => a.d - b.d)[0]?.z;
    return {
      allowed: true, lostMode,
      fix: {
        latitude: f.latitude, longitude: f.longitude, accuracyM: f.accuracyM, capturedAt: f.capturedAt.toISOString(),
        batteryPercent: f.batteryPercent, reason: f.reason, zoneName: zone?.name ?? null,
      },
    };
  }

  /** One sentence for an alert: where the phone last was and when, never more precise than the fix itself. */
  async lastKnownSentence(childId: string, deviceId: string, now = new Date()): Promise<{ text: string; data: Record<string, string | number> } | null> {
    const k = await this.lastKnown(childId, deviceId, now);
    if (!k.fix) return null;
    const ageMin = Math.max(0, Math.round((now.getTime() - Date.parse(k.fix.capturedAt)) / 60_000));
    const when = ageMin < 60 ? `${ageMin} min ago` : ageMin < 48 * 60 ? `${Math.round(ageMin / 60)} h ago` : `${Math.round(ageMin / 1440)} days ago`;
    const where = k.fix.zoneName ? `at ${k.fix.zoneName}` : `${k.fix.latitude.toFixed(4)}, ${k.fix.longitude.toFixed(4)}`;
    const batt = k.fix.batteryPercent !== null ? `, battery ${k.fix.batteryPercent}%` : '';
    return {
      text: `Last known location: ${where} (${when}${batt}).`,
      data: { latitude: k.fix.latitude, longitude: k.fix.longitude, locationAt: k.fix.capturedAt },
    };
  }

  // ───────── safe zones ─────────

  async createZone(userId: string, childId: string, dto: CreateZoneDto) {
    await this.access.child(userId, childId);
    const count = await this.prisma.safeZone.count({ where: { childId } });
    if (count >= MAX_ZONES_PER_CHILD) throw new BadRequestException(`A child can have at most ${MAX_ZONES_PER_CHILD} safe zones`);
    return this.prisma.safeZone.create({
      data: { childId, name: dto.name.trim(), kind: dto.kind ?? 'OTHER', latitude: dto.latitude, longitude: dto.longitude, radiusM: dto.radiusM },
    });
  }

  async listZones(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    const zones = await this.prisma.safeZone.findMany({ where: { childId }, orderBy: { createdAt: 'asc' } });
    // Zones only fire while location sharing is on, so the app needs to say so rather than let a parent think they are protected.
    return { locationSharingEnabled: child.locationSharingEnabled, zones };
  }

  async deleteZone(userId: string, zoneId: string) {
    const z = await this.prisma.safeZone.findUnique({ where: { id: zoneId } });
    if (!z) throw new NotFoundException('Not found');
    await this.access.child(userId, z.childId);
    await this.prisma.safeZone.delete({ where: { id: zoneId } });
    return { ok: true };
  }

  /**
   * Called after fixes were stored. Walks the fixes oldest-first so a phone catching up after being offline settles
   * on the right state, and raises at most one alert per zone (the latest change), never one per fix.
   * The first fix after a zone is created only records the state: a child already at home when the parent adds
   * "Home" must not trigger "arrived at Home".
   */
  async evaluateFixes(device: { id: string; childId: string }, fixes: { latitude: number; longitude: number; accuracyM?: number | null; capturedAt: Date }[]) {
    const zones = await this.prisma.safeZone.findMany({ where: { childId: device.childId } });
    if (!zones.length) return;
    const ordered = [...fixes].filter((f) => (f.accuracyM ?? 0) <= MAX_USEFUL_ACCURACY_M).sort((a, b) => a.capturedAt.getTime() - b.capturedAt.getTime());
    if (!ordered.length) return;
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: device.childId } });
    for (const z of zones) {
      let inside = z.inside; let changedAt = z.changedAt; let event: 'ENTER' | 'EXIT' | null = null; let eventAt: Date | null = null;
      for (const f of ordered) {
        const d = distanceM(z.latitude, z.longitude, f.latitude, f.longitude);
        if (inside === null) { inside = d <= z.radiusM; changedAt = f.capturedAt; continue; }
        if (!inside && d <= z.radiusM) { inside = true; changedAt = f.capturedAt; event = 'ENTER'; eventAt = f.capturedAt; }
        else if (inside && d > z.radiusM * ZONE_LEAVE_FACTOR) { inside = false; changedAt = f.capturedAt; event = 'EXIT'; eventAt = f.capturedAt; }
      }
      if (inside === z.inside) continue;
      // compare-and-set so two overlapping uploads cannot both announce the same arrival
      const r = await this.prisma.safeZone.updateMany({ where: { id: z.id, inside: z.inside === null ? null : z.inside }, data: { inside, changedAt } });
      if (!r.count || !event) continue;
      const verb = event === 'ENTER' ? 'arrived at' : 'left';
      await this.notifications.notifyGuardians(child.familyId, 'SAFETY_ALERT', `${child.displayName} ${verb} ${z.name}`,
        `${child.displayName} ${verb} ${z.name} at ${(eventAt ?? new Date()).toISOString().slice(11, 16)} UTC.`,
        { kind: event === 'ENTER' ? 'ZONE_ENTER' : 'ZONE_EXIT', childId: child.id, zoneId: z.id, zoneName: z.name });
    }
  }

  // ───────── SOS ─────────

  /**
   * The child pressed the SOS button. Location is whatever the phone attaches to this one deliberate press; it does not
   * depend on (and does not turn on) continuous location sharing, because the child is choosing to share it right now.
   */
  async sos(device: { id: string; childId: string; familyId: string }, dto: SosDto) {
    if ((dto.latitude === undefined) !== (dto.longitude === undefined)) throw new BadRequestException('latitude and longitude go together');
    const recent = await this.prisma.sosAlert.findFirst({
      where: { deviceId: device.id, acknowledgedAt: null, createdAt: { gt: new Date(Date.now() - 60_000) } }, orderBy: { createdAt: 'desc' },
    });
    if (recent) return { id: recent.id, sent: false, note: 'Your SOS was already sent a moment ago.' };
    const [child, dev] = await Promise.all([
      this.prisma.childProfile.findUniqueOrThrow({ where: { id: device.childId } }),
      this.prisma.device.findUniqueOrThrow({ where: { id: device.id }, select: { name: true } }),
    ]);
    const a = await this.prisma.sosAlert.create({
      data: { childId: device.childId, deviceId: device.id, latitude: dto.latitude, longitude: dto.longitude, accuracyM: dto.accuracyM, message: dto.message?.trim() || null },
    });
    await this.notifications.notifyGuardians(device.familyId, 'SAFETY_ALERT', `SOS from ${child.displayName}`,
      `${child.displayName} pressed SOS on ${dev.name}.${dto.message ? ` "${dto.message.trim()}"` : ''}${dto.latitude !== undefined ? ' Their location is attached.' : ' No location was available.'}`,
      { kind: 'SOS', sosId: a.id, childId: child.id, deviceId: device.id, ...(dto.latitude !== undefined ? { latitude: dto.latitude, longitude: dto.longitude! } : {}) });
    return { id: a.id, sent: true, note: 'Your parent has been told.' };
  }

  async listSos(userId: string, childId: string) {
    await this.access.child(userId, childId);
    return this.prisma.sosAlert.findMany({ where: { childId }, orderBy: { createdAt: 'desc' }, take: 50 });
  }

  async acknowledgeSos(userId: string, id: string) {
    const a = await this.prisma.sosAlert.findUnique({ where: { id } });
    if (!a) throw new NotFoundException('Not found');
    await this.access.child(userId, a.childId);
    await this.prisma.sosAlert.updateMany({ where: { id, acknowledgedAt: null }, data: { acknowledgedAt: new Date(), acknowledgedBy: userId } });
    return { ok: true };
  }

  // ───────── safety signals ─────────

  /** `known` is the set of packages the device already had; the first sync (nothing known) is a baseline, not a flood of alerts. */
  async onAppsSynced(device: { id: string; childId: string }, fresh: { packageName: string; label: string; categoryKey: string | null; isSystem: boolean }[], baseline: boolean) {
    if (baseline) return;
    const apps = fresh.filter((a) => !a.isSystem).slice(0, 10);
    if (!apps.length) return;
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: device.childId } });
    for (const a of apps) {
      const unknown = !a.categoryKey;
      await this.prisma.safetySignal.create({
        data: {
          childId: child.id, deviceId: device.id, kind: SignalKind.NEW_APP, packageName: a.packageName,
          title: `New app: ${a.label}`,
          detail: unknown ? `${a.label} (${a.packageName}) was installed and FamilyGuard could not tell what kind of app it is.` : `${a.label} (${a.packageName}) was installed. Category: ${a.categoryKey}.`,
        },
      });
    }
    const names = apps.map((a) => a.label);
    await this.notifications.notifyGuardians(child.familyId, 'SAFETY_ALERT',
      apps.length === 1 ? `New app on ${child.displayName}'s phone` : `${apps.length} new apps on ${child.displayName}'s phone`,
      `${names.join(', ')} ${apps.length === 1 ? 'was' : 'were'} installed. Open Safety to review.`,
      { kind: 'NEW_APP', childId: child.id, count: apps.length });
  }

  /** Today far above this child's own recent normal. Compared with their history, never with other children. */
  async onUsage(device: { id: string; childId: string }) {
    const since = new Date(Date.now() - 16 * 86_400_000);
    const rows = await this.prisma.applicationUsage.groupBy({
      by: ['usageDate'], where: { device: { childId: device.childId }, usageDate: { gte: since } }, _sum: { foregroundMs: true },
    });
    if (rows.length < HEAVY_MIN_BASELINE_DAYS + 1) return;
    const days = rows.map((r) => ({ d: r.usageDate.toISOString().slice(0, 10), ms: Number(r._sum.foregroundMs ?? 0) })).sort((a, b) => (a.d < b.d ? -1 : 1));
    const latest = days[days.length - 1];
    const prior = days.slice(0, -1);
    if (prior.length < HEAVY_MIN_BASELINE_DAYS) return;
    const avg = prior.reduce((s, x) => s + x.ms, 0) / prior.length;
    if (latest.ms < HEAVY_MIN_MS || latest.ms < avg * HEAVY_FACTOR) return;
    const already = await this.prisma.safetySignal.findFirst({ where: { childId: device.childId, kind: 'HEAVY_USAGE', detail: { contains: latest.d } } });
    if (already) return;
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: device.childId } });
    const fmt = (ms: number) => `${Math.floor(ms / 3600_000)}h ${String(Math.round((ms % 3600_000) / 60_000)).padStart(2, '0')}m`;
    await this.prisma.safetySignal.create({
      data: { childId: child.id, deviceId: device.id, kind: 'HEAVY_USAGE', title: `Much more screen time than usual`, detail: `On ${latest.d} ${child.displayName} used the phone for ${fmt(latest.ms)}; their usual is about ${fmt(avg)}.` },
    });
    await this.notifications.notifyGuardians(child.familyId, 'SAFETY_ALERT', `Unusually high screen time for ${child.displayName}`,
      `${fmt(latest.ms)} on ${latest.d}, against a usual ${fmt(avg)}.`, { kind: 'HEAVY_USAGE', childId: child.id });
  }

  async listSignals(userId: string, childId: string, includeDismissed: boolean) {
    await this.access.child(userId, childId);
    return this.prisma.safetySignal.findMany({
      where: { childId, ...(includeDismissed ? {} : { dismissedAt: null }) }, orderBy: { createdAt: 'desc' }, take: 100,
    });
  }

  async dismissSignal(userId: string, id: string) {
    const s = await this.prisma.safetySignal.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Not found');
    await this.access.child(userId, s.childId);
    await this.prisma.safetySignal.updateMany({ where: { id, dismissedAt: null }, data: { dismissedAt: new Date() } });
    return { ok: true };
  }

  // ───────── battery, back-online and removal-protection escalation (driven by heartbeats and the sweep) ─────────

  /** Runs inside every heartbeat. `previous` is the device row as it was before this heartbeat was stored. */
  async onHeartbeat(
    deviceId: string,
    previous: { lastSeenAt: Date | null; lowBatteryAlertedAt: Date | null; protectionLostAt: Date | null; removalProtection: 'NONE' | 'ADMIN' | 'LOCKED' },
    dto: { batteryPercent?: number; batteryCharging?: boolean; removalProtection?: 'NONE' | 'ADMIN' | 'LOCKED' },
  ) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });

    if (dto.batteryPercent !== undefined) {
      const charging = dto.batteryCharging === true;
      await this.prisma.device.update({ where: { id: deviceId }, data: { batteryPercent: dto.batteryPercent, batteryCharging: dto.batteryCharging ?? null } });
      if (dto.batteryPercent <= LOW_BATTERY_PERCENT && !charging && !previous.lowBatteryAlertedAt) {
        await this.prisma.device.update({ where: { id: deviceId }, data: { lowBatteryAlertedAt: new Date() } });
        const last = await this.lastKnownSentence(d.childId, deviceId).catch(() => null);
        await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', `${d.child.displayName}'s phone battery is low`,
          `${d.name} is at ${dto.batteryPercent}% and not charging. It may switch off soon.${last ? ` ${last.text}` : ''}`,
          { kind: 'LOW_BATTERY', deviceId, childId: d.childId, percent: dto.batteryPercent, ...(last?.data ?? {}) });
      } else if (previous.lowBatteryAlertedAt && (charging || dto.batteryPercent >= BATTERY_RECOVERED_PERCENT)) {
        await this.prisma.device.update({ where: { id: deviceId }, data: { lowBatteryAlertedAt: null } });
      }
    }

    // Back online: only worth saying if the family was told it went offline.
    if (previous.lastSeenAt && previous.lastSeenAt < minutesFromNow(-OFFLINE_AFTER_MIN)) {
      const told = await this.prisma.notification.findFirst({
        where: { type: 'DEVICE_DISCONNECTED', createdAt: { gt: previous.lastSeenAt }, data: { path: ['deviceId'], equals: deviceId } }, select: { id: true },
      });
      if (told) {
        await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', `${d.name} is back online`,
          `${d.child.displayName}'s phone connected again.`, { kind: 'BACK_ONLINE', deviceId, childId: d.childId });
      }
    }

    // Removal protection: remember when it was lost so the sweep can keep reminding; clear it when fully restored.
    if (dto.removalProtection) {
      if (RANK[dto.removalProtection] < RANK[previous.removalProtection]) {
        await this.prisma.device.update({ where: { id: deviceId }, data: { protectionLostAt: new Date(), protectionAlertCount: 0 } });
      } else if (previous.protectionLostAt && dto.removalProtection === 'LOCKED') {
        await this.prisma.device.update({ where: { id: deviceId }, data: { protectionLostAt: null, protectionAlertCount: 0 } });
        await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', 'Removal protection is back on',
          `${d.name} is protected against removal again.`, { kind: 'PROTECTION_RESTORED', deviceId, childId: d.childId });
      }
    }
  }

  /** Called every 30 s by the job runner. Escalating reminders while removal protection stays off. */
  async sweep(now = new Date()) {
    const lost = await this.prisma.device.findMany({
      where: { status: 'ACTIVE', protectionLostAt: { not: null }, protectionAlertCount: { lt: PROTECTION_REMINDER_MINUTES.length } }, include: { child: true },
    });
    let sent = 0;
    for (const d of lost) {
      const due = minutesFromNow(-PROTECTION_REMINDER_MINUTES[d.protectionAlertCount], now);
      if (!d.protectionLostAt || d.protectionLostAt > due) continue;
      const r = await this.prisma.device.updateMany({ where: { id: d.id, protectionAlertCount: d.protectionAlertCount }, data: { protectionAlertCount: { increment: 1 } } });
      if (!r.count) continue;
      const mins = Math.round((now.getTime() - d.protectionLostAt.getTime()) / 60_000);
      await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', `Still unprotected: ${d.name}`,
        `Removal protection on ${d.name} has been off for ${mins >= 60 ? `${Math.round(mins / 60)} h` : `${mins} min`}. ${d.child.displayName} can still uninstall FamilyGuard.`,
        { kind: 'PROTECTION_STILL_OFF', deviceId: d.id, childId: d.childId, reminder: d.protectionAlertCount + 1 });
      sent++;
    }
    if (sent) this.log.log(`protection reminders sent: ${sent}`);
    return { protectionReminders: sent };
  }

  // ───────── browsing summary (domain level only) ─────────

  async ingestWebUsage(device: { id: string; childId: string }, dto: WebUsageBatchDto) {
    const tomorrow = new Date(Date.now() + 24 * 3600_000).toISOString().slice(0, 10);
    const merged = new Map<string, { date: string; domain: string; category: string; visits: number }>();
    for (const e of dto.entries) {
      if (Number.isNaN(Date.parse(e.date))) throw new BadRequestException(`Invalid date ${e.date}`);
      if (e.date > tomorrow) throw new BadRequestException(`Date ${e.date} is in the future`);
      const k = `${e.date}|${e.domain}`; const cur = merged.get(k);
      merged.set(k, { ...e, visits: Math.max(cur?.visits ?? 0, e.visits) });
    }
    const rows = [...merged.values()];
    await this.prisma.$executeRaw`
      INSERT INTO web_domain_usage (device_id, child_id, usage_date, domain, category, visits, updated_at)
      SELECT ${device.id}::uuid, ${device.childId}::uuid, t.d, t.dom, t.c, t.v, now()
      FROM unnest(${rows.map((r) => r.date)}::date[], ${rows.map((r) => r.domain)}::text[], ${rows.map((r) => r.category)}::text[], ${rows.map((r) => r.visits)}::int[]) AS t(d, dom, c, v)
      ON CONFLICT (device_id, usage_date, domain) DO UPDATE SET
        visits = GREATEST(web_domain_usage.visits, EXCLUDED.visits), category = EXCLUDED.category, updated_at = now()`;
    return { accepted: rows.length };
  }

  async webSummary(userId: string, childId: string, from: string, to: string) {
    await this.access.child(userId, childId);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new BadRequestException('from and to must be YYYY-MM-DD');
    const f = new Date(`${from}T00:00:00Z`); const t = new Date(`${to}T00:00:00Z`);
    if (f > t) throw new BadRequestException('from must not be after to');
    if ((t.getTime() - f.getTime()) / 86_400_000 > 31) throw new BadRequestException('Range is limited to 31 days');
    const where = { childId, usageDate: { gte: f, lte: t } };
    const [cats, domains] = await Promise.all([
      this.prisma.webDomainUsage.groupBy({ by: ['category'], where, _sum: { visits: true }, orderBy: { _sum: { visits: 'desc' } } }),
      this.prisma.webDomainUsage.groupBy({ by: ['domain', 'category'], where, _sum: { visits: true }, orderBy: { _sum: { visits: 'desc' } }, take: 15 }),
    ]);
    const total = cats.reduce((s, c) => s + (c._sum.visits ?? 0), 0);
    return {
      from, to, totalVisits: total,
      byCategory: cats.map((c) => ({ category: c.category, visits: c._sum.visits ?? 0 })),
      topDomains: domains.map((d) => ({ domain: d.domain, category: d.category, visits: d._sum.visits ?? 0 })),
      note: 'Domain names and categories only. FamilyGuard never records full addresses, page titles, searches or content.',
    };
  }
}

export const OFFLINE_AFTER_MIN = 15;
