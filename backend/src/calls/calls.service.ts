import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { CommandsService } from '../commands/commands.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CallBatchDto, CallMeDto, ShareContactsDto } from './calls.dto';
import { CALL_DEFAULTS, CALL_ME_PER_HOUR, CALL_ME_TTL_MIN, callBlockers, cleanPhone, isUnknown, MAX_AGE_DAYS, repeatedUnknown, UNKNOWN_WINDOW_HOURS } from './calls-rules';

const ONLINE_WITHIN_MS = 3 * 60_000;

/**
 * Call controls. Blocking and quiet hours are enforced by the phone from the signed policy (see RestrictionsService). This service holds the
 * call log the phone reports (who, when, how long; never audio and never message text), raises the unknown-caller alert, and sends the
 * "call me" prompt, which the child sees and answers with one tap: nothing is ever dialled for them.
 */
@Injectable()
export class CallsService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly commands: CommandsService,
    private readonly audit: AuditService, private readonly notifications: NotificationsService,
  ) {}

  /** Everything the Calls screen needs in one call. */
  async view(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    const [settings, blocked, trusted, devices, recent] = await Promise.all([
      this.prisma.callControlSettings.findUnique({ where: { childId } }),
      this.prisma.blockedNumber.findMany({ where: { childId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, phone: true, addedByChild: true } }),
      this.prisma.trustedContact.findMany({ where: { childId }, orderBy: { createdAt: 'asc' }, select: { id: true, name: true, phone: true } }),
      this.prisma.device.findMany({ where: { childId, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } }),
      this.prisma.remoteCommand.findMany({ where: { childId, type: 'CALL_ME' }, orderBy: { createdAt: 'desc' }, take: 5 }),
    ]);
    const s = { ...CALL_DEFAULTS, ...(settings ?? {}) };
    const blockingWanted = blocked.length > 0 || s.quietEnabled || s.quietDuringBedtime || s.quietDuringSchool || child.trustedContactsOnly;
    const now = Date.now();
    return {
      child: { id: child.id, name: child.displayName },
      settings: {
        logEnabled: s.logEnabled, unknownAlertEnabled: s.unknownAlertEnabled, unknownAlertThreshold: s.unknownAlertThreshold,
        quietEnabled: s.quietEnabled, quietDaysMask: s.quietDaysMask, quietStartMinute: s.quietStartMinute, quietEndMinute: s.quietEndMinute,
        quietTimezone: s.quietTimezone, quietDuringBedtime: s.quietDuringBedtime, quietDuringSchool: s.quietDuringSchool,
      },
      blocked, trusted,
      // Present only while the child shares them.
      contactsSharedAt: child.contactsSharedAt?.toISOString() ?? null,
      contacts: child.contactsSharedAt ? await this.prisma.phoneContact.findMany({ where: { childId }, orderBy: { name: 'asc' }, select: { name: true, phone: true } }) : [],
      trustedContactsOnly: child.trustedContactsOnly,
      devices: devices.map((d) => ({
        id: d.id, name: d.name, online: d.lastSeenAt !== null && now - d.lastSeenAt.getTime() < ONLINE_WITHIN_MS,
        screeningHeld: d.callScreeningHeld, logAllowed: d.callLogConsent, logPermission: d.callLogPermission,
        blockers: callBlockers(d, s.logEnabled || s.unknownAlertEnabled, child.displayName, blockingWanted),
      })),
      callMe: recent.map((c) => ({ id: c.id, status: c.status, createdAt: c.createdAt.toISOString(), payload: c.payload })),
    };
  }

  async log(userId: string, childId: string, limit = 100, direction?: string) {
    await this.access.child(userId, childId);
    const rows = await this.prisma.callLogEntry.findMany({
      where: { childId, ...(direction ? { direction: direction as never } : {}) }, orderBy: { startedAt: 'desc' }, take: Math.min(Math.max(limit || 100, 1), 300),
    });
    const trusted = await this.prisma.trustedContact.findMany({ where: { childId }, select: { phone: true } });
    return rows.map((r) => ({
      id: r.id, phone: r.phone, name: r.name, direction: r.direction, startedAt: r.startedAt.toISOString(), durationSec: r.durationSec, reason: r.reason,
      unknown: isUnknown(r.name, r.phone, trusted),
    }));
  }

  async clearLog(userId: string, childId: string) {
    const child = await this.access.child(userId, childId);
    const r = await this.prisma.callLogEntry.deleteMany({ where: { childId } });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'CALL_LOG_CLEARED', entity: 'child_profiles', entityId: childId, metadata: { deleted: r.count } });
    return { deleted: r.count };
  }

  /** The child turns sharing on (sending the whole list) or off (which deletes what was sent). */
  async shareContacts(deviceId: string, dto: ShareContactsDto) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
    if (d.status !== 'ACTIVE') throw new ConflictException('This phone is no longer paired');
    const contacts = dto.share ? [...new Map((dto.contacts ?? []).map((c) => [c.phone, c])).values()] : [];
    await this.prisma.$transaction([
      this.prisma.phoneContact.deleteMany({ where: { childId: d.childId } }),
      this.prisma.phoneContact.createMany({ data: contacts.map((c) => ({ childId: d.childId, name: c.name, phone: c.phone })) }),
      this.prisma.childProfile.update({ where: { id: d.childId }, data: { contactsSharedAt: dto.share ? new Date() : null } }),
    ]);
    return { shared: dto.share, count: contacts.length };
  }

  /** What the child's own screen shows: whether they are sharing, and what is blocked and by whom. */
  async contactSharing(deviceId: string) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
    const blocked = await this.prisma.blockedNumber.findMany({ where: { childId: d.childId }, orderBy: { createdAt: 'asc' }, select: { name: true, phone: true, addedByChild: true } });
    return { shared: d.child.contactsSharedAt !== null, blocked };
  }

  /** The phone uploads what it saw. Accepted only while both switches are on, so a phone cannot send a log nobody agreed to. */
  async ingest(deviceId: string, dto: CallBatchDto) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
    if (d.status !== 'ACTIVE') throw new ConflictException('This phone is no longer paired');
    const settings = await this.prisma.callControlSettings.findUnique({ where: { childId: d.childId } });
    if (!settings?.logEnabled) throw new ConflictException({ error: 'CALL_LOG_OFF', message: 'The call log is not turned on for this child.' });
    if (!d.callLogConsent) throw new ConflictException({ error: 'CHILD_HAS_NOT_ALLOWED', message: 'The child has not allowed call sharing on the phone.' });
    const now = new Date();
    const oldest = now.getTime() - MAX_AGE_DAYS * 86_400_000;
    const rows = dto.entries
      .filter((e) => e.startedAtMs >= oldest && e.startedAtMs <= now.getTime() + 5 * 60_000)
      .map((e) => ({ deviceId, childId: d.childId, phone: cleanPhone(e.phone) || e.phone.slice(0, 32), name: e.name?.trim() || null, direction: e.direction, startedAt: new Date(e.startedAtMs), durationSec: e.durationSec, reason: e.reason ?? null }));
    const stored = (await this.prisma.callLogEntry.createMany({ data: rows, skipDuplicates: true })).count;
    const alerted = settings.unknownAlertEnabled ? await this.checkUnknown(d, rows, settings.unknownAlertThreshold, now) : 0;
    return { received: dto.entries.length, accepted: rows.length, stored, alerted };
  }

  /**
   * Tells the guardians when one number that is neither saved on the phone nor approved by the parent has reached the threshold within a day.
   * Once per number per day. Counts come from the stored log, which is why the alert cannot be on without it.
   */
  private async checkUnknown(d: { id: string; childId: string; child: { familyId: string; displayName: string } }, batch: { phone: string; name: string | null; direction: string; startedAt: Date }[], threshold: number, now: Date) {
    const trusted = await this.prisma.trustedContact.findMany({ where: { childId: d.childId }, select: { phone: true } });
    const since = new Date(now.getTime() - UNKNOWN_WINDOW_HOURS * 3600_000);
    // Entries stored by this batch are already in the log; the filter below only guards against counting one twice.
    const stored = await this.prisma.callLogEntry.findMany({ where: { childId: d.childId, startedAt: { gt: since } }, select: { phone: true, name: true, direction: true, startedAt: true } });
    const all = [...stored, ...batch.filter((b) => !stored.some((s) => s.phone === b.phone && s.startedAt.getTime() === b.startedAt.getTime() && s.direction === b.direction))];
    const hits = repeatedUnknown(all as never, trusted, threshold, now);
    let alerted = 0;
    for (const h of hits) {
      const guardians = await this.access.guardianIds(d.child.familyId);
      const recent = await this.prisma.notification.findFirst({
        where: { userId: guardians[0], createdAt: { gt: since }, data: { path: ['phone'], equals: h.phone } },
      });
      if (recent) continue;
      await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', 'Repeated calls from an unknown number',
        `${h.phone} called ${d.child.displayName}'s phone ${h.count} times in a day. It is not saved on the phone and not on the trusted list.`,
        { kind: 'UNKNOWN_CALLER', deviceId: d.id, childId: d.childId, phone: h.phone, count: h.count });
      alerted++;
    }
    return alerted;
  }

  /** Asks the child to call a parent back. The child sees the request and taps to open the dialer: nothing is dialled for them. */
  async callMe(userId: string, deviceId: string, dto: CallMeDto) {
    const d = await this.access.device(userId, deviceId);
    if (d.status !== 'ACTIVE') throw new ConflictException('This phone is no longer paired');
    const used = await this.prisma.remoteCommand.count({ where: { deviceId, type: 'CALL_ME', createdAt: { gt: new Date(Date.now() - 3600_000) } } });
    if (used >= CALL_ME_PER_HOUR) throw new HttpException({ error: 'TOO_MANY_REQUESTS', message: `At most ${CALL_ME_PER_HOUR} call-me requests an hour for one phone.` }, HttpStatus.TOO_MANY_REQUESTS);
    const me = await this.prisma.parentProfile.findUnique({ where: { userId }, select: { displayName: true } });
    const payload: Prisma.InputJsonObject = { name: dto.name.trim(), phone: dto.phone, ...(dto.note ? { note: dto.note.trim() } : {}), requestedBy: me?.displayName ?? 'A guardian' };
    await this.audit.record({ actorUserId: userId, familyId: d.child.familyId, action: 'CALL_ME_SENT', entity: 'devices', entityId: d.id });
    const { command } = await this.commands.issue({ userId, device: d, type: 'CALL_ME', payload, ttlMinutes: CALL_ME_TTL_MIN });
    return { ...this.commands.view(command), online: d.lastSeenAt !== null && Date.now() - d.lastSeenAt.getTime() < ONLINE_WITHIN_MS };
  }

  validateQuiet(start?: number, end?: number) {
    if (start !== undefined && end !== undefined && start === end) throw new BadRequestException('Quiet hours need different start and end times');
  }
}
