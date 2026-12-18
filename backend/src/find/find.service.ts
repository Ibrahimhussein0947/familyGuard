import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { CommandsService } from '../commands/commands.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SafetyService } from '../safety/safety.service';
import { LostModeDto } from './find.dto';

export const LOST_MODE_HOURS = 24; // lost mode always ends on its own; a guardian has to renew it on purpose
const ONLINE_WITHIN_MIN = 15;
const ERASE_TTL_MIN = 7 * 24 * 60; // the phone may be off for days; the request waits that long

/**
 * Lost or stolen phone. Principles: each action is something a guardian does on purpose and is told about
 * (every guardian gets a notification, each is audited); nothing is silent toward the child (the phone shows
 * lost mode and rings audibly); location is only ever shown when sharing is on or the phone is in lost mode;
 * and "erase" only removes FamilyGuard's own data, never the child's photos, messages or accounts.
 */
@Injectable()
export class FindPhoneService {
  private readonly log = new Logger('FindPhone');
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly commands: CommandsService,
    private readonly safety: SafetyService, private readonly notifications: NotificationsService, private readonly audit: AuditService,
    private readonly crypto: CryptoService,
  ) {}

  private async activeDevice(userId: string, deviceId: string) {
    const d = await this.access.device(userId, deviceId); // 404 for anyone outside the family
    if (d.status !== 'ACTIVE') throw new ConflictException('This phone is no longer paired');
    return d;
  }

  private async latestCommand(deviceId: string, type: 'LOCATE_NOW' | 'RING_DEVICE' | 'WIPE_DATA') {
    const c = await this.prisma.remoteCommand.findFirst({ where: { deviceId, type }, orderBy: { createdAt: 'desc' } });
    return c ? this.commands.view(c) : null;
  }

  /** Everything the Find screen needs in one call. */
  async status(userId: string, deviceId: string) {
    const d = await this.access.device(userId, deviceId);
    const now = new Date();
    const [known, locate, ring, erase] = await Promise.all([
      this.safety.lastKnown(d.childId, d.id, now), this.latestCommand(d.id, 'LOCATE_NOW'), this.latestCommand(d.id, 'RING_DEVICE'), this.latestCommand(d.id, 'WIPE_DATA'),
    ]);
    const lostActive = d.lostModeUntil !== null && d.lostModeUntil > now;
    return {
      device: {
        id: d.id, name: d.name, status: d.status, lastSeenAt: d.lastSeenAt, batteryPercent: d.batteryPercent, batteryCharging: d.batteryCharging,
        online: d.lastSeenAt !== null && now.getTime() - d.lastSeenAt.getTime() < ONLINE_WITHIN_MIN * 60_000,
      },
      sharingEnabled: d.child.locationSharingEnabled,
      canLocate: known.allowed,
      locationNote: known.allowed ? null : 'Location sharing is off, so FamilyGuard does not show or collect this phone\'s location. Turn on lost mode if the phone is lost or stolen.',
      lastFix: known.fix,
      lostMode: lostActive ? { since: d.lostModeSince, until: d.lostModeUntil, message: d.lostModeMessage, contactPhone: d.lostModeContact } : null,
      locate, ring,
      erase: d.wipeRequestedAt && erase && ['PENDING', 'SENT', 'RECEIVED'].includes(erase.status) ? { requestedAt: d.wipeRequestedAt, command: erase } : null,
    };
  }

  async locate(userId: string, deviceId: string) {
    const d = await this.activeDevice(userId, deviceId);
    const known = await this.safety.lastKnown(d.childId, d.id);
    if (!known.allowed) {
      throw new ConflictException('Location sharing is off for this child, so FamilyGuard will not ask the phone for its location. If the phone is lost or stolen, turn on lost mode first.');
    }
    await this.audit.record({ actorUserId: userId, familyId: d.child.familyId, action: 'DEVICE_LOCATE_REQUESTED', entity: 'devices', entityId: d.id });
    const { command } = await this.commands.issue({ userId, device: d, type: 'LOCATE_NOW', ttlMinutes: 30 });
    return this.commands.view(command);
  }

  /** Ringing reveals nothing about where the phone is, so it needs no location permission. The phone shows that it is being rung. */
  async ring(userId: string, deviceId: string, seconds = 30) {
    const d = await this.activeDevice(userId, deviceId);
    await this.audit.record({ actorUserId: userId, familyId: d.child.familyId, action: 'DEVICE_RING_REQUESTED', entity: 'devices', entityId: d.id });
    const { command } = await this.commands.issue({ userId, device: d, type: 'RING_DEVICE', payload: { seconds }, ttlMinutes: 60 });
    return this.commands.view(command);
  }

  async setLostMode(userId: string, deviceId: string, dto: LostModeDto) {
    const d = await this.activeDevice(userId, deviceId);
    const familyId = d.child.familyId;
    const now = new Date();
    if (!dto.enabled) {
      await this.prisma.device.update({ where: { id: d.id }, data: { lostModeUntil: null, lostModeSince: null, lostModeMessage: null, lostModeContact: null, lostModeBy: null } });
      await this.audit.record({ actorUserId: userId, familyId, action: 'LOST_MODE_DISABLED', entity: 'devices', entityId: d.id });
      const { command } = await this.commands.issue({ userId, device: d, type: 'DISABLE_LOST_MODE', ttlMinutes: 7 * 24 * 60 });
      await this.notifications.notifyGuardians(familyId, 'SAFETY_ALERT', `Lost mode turned off for ${d.name}`,
        `Lost mode was turned off for ${d.name}. Location is back to following the sharing setting.`, { kind: 'LOST_MODE_OFF', deviceId: d.id, childId: d.childId });
      return { enabled: false, command: this.commands.view(command) };
    }
    const until = new Date(now.getTime() + LOST_MODE_HOURS * 3600_000);
    const since = d.lostModeUntil && d.lostModeUntil > now ? d.lostModeSince ?? now : now;
    const message = dto.message?.trim() || null;
    await this.prisma.device.update({
      where: { id: d.id }, data: { lostModeUntil: until, lostModeSince: since, lostModeMessage: message, lostModeContact: dto.contactPhone ?? null, lostModeBy: userId },
    });
    await this.audit.record({ actorUserId: userId, familyId, action: 'LOST_MODE_ENABLED', entity: 'devices', entityId: d.id });
    const { command } = await this.commands.issue({
      userId, device: d, type: 'ENABLE_LOST_MODE', ttlMinutes: 7 * 24 * 60,
      payload: { message, contactPhone: dto.contactPhone ?? null, since: since.toISOString(), until: until.toISOString() },
    });
    await this.notifications.notifyGuardians(familyId, 'SAFETY_ALERT', `Lost mode turned on for ${d.name}`,
      `Lost mode is on for ${d.name} for the next ${LOST_MODE_HOURS} hours. The phone shows a lost message and reports its location while it is on. ${d.child.displayName} can see this on the phone.`,
      { kind: 'LOST_MODE_ON', deviceId: d.id, childId: d.childId });
    return { enabled: true, until: until.toISOString(), command: this.commands.view(command) };
  }

  /** Signed, so the phone can restore lost mode after a restart without trusting anything but the server. */
  async deviceLostMode(deviceId: string) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId } });
    const now = new Date();
    const active = d.lostModeUntil !== null && d.lostModeUntil > now;
    const body = {
      deviceId, active, message: active ? d.lostModeMessage : null, contactPhone: active ? d.lostModeContact : null,
      since: active ? d.lostModeSince?.toISOString() ?? null : null, until: active ? d.lostModeUntil!.toISOString() : null, serverTime: now.toISOString(),
    };
    return { ...body, signature: this.crypto.signJson(body) };
  }

  /** Runs once a minute. Lost mode never outlives its 24 hours unless a guardian renewed it. */
  async expireLostModes(now = new Date()) {
    const due = await this.prisma.device.findMany({ where: { lostModeUntil: { not: null, lte: now } }, include: { child: true } });
    let n = 0;
    for (const d of due) {
      const r = await this.prisma.device.updateMany({
        where: { id: d.id, lostModeUntil: d.lostModeUntil },
        data: { lostModeUntil: null, lostModeSince: null, lostModeMessage: null, lostModeContact: null, lostModeBy: null },
      });
      if (!r.count) continue;
      n++;
      await this.audit.record({ actorUserId: d.lostModeBy ?? undefined, familyId: d.child.familyId, action: 'LOST_MODE_EXPIRED', entity: 'devices', entityId: d.id });
      if (d.status === 'ACTIVE' && d.lostModeBy) await this.commands.issue({ userId: d.lostModeBy, device: d, type: 'DISABLE_LOST_MODE', ttlMinutes: 7 * 24 * 60 });
      await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', `Lost mode ended for ${d.name}`,
        `Lost mode ended automatically after ${LOST_MODE_HOURS} hours. Turn it on again if the phone is still missing.`, { kind: 'LOST_MODE_ENDED', deviceId: d.id, childId: d.childId });
    }
    if (n) this.log.log(`lost mode expired on ${n} device(s)`);
    return { expired: n };
  }

  /**
   * Asks the phone to erase FamilyGuard's own data (policy, cached usage, tokens) and unpair itself. It does NOT wipe the phone
   * and never touches the child's own content. The pairing is only revoked once the phone confirms, because a phone that is still
   * paired is the one that can still receive the request.
   */
  async requestErase(userId: string, deviceId: string) {
    const d = await this.activeDevice(userId, deviceId);
    await this.prisma.device.update({ where: { id: d.id }, data: { wipeRequestedAt: new Date() } });
    await this.audit.record({ actorUserId: userId, familyId: d.child.familyId, action: 'ERASE_REQUESTED', entity: 'devices', entityId: d.id });
    const { command } = await this.commands.issue({
      userId, device: d, type: 'WIPE_DATA', payload: { scope: 'FAMILYGUARD_DATA', unpairAfter: true }, ttlMinutes: ERASE_TTL_MIN,
    });
    await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', `Erase requested for ${d.name}`,
      `FamilyGuard was asked to erase its data from ${d.name} and unpair it. It happens the next time the phone connects. Your child's own photos, messages and accounts are not touched.`,
      { kind: 'ERASE_REQUESTED', deviceId: d.id, childId: d.childId });
    return this.commands.view(command);
  }

  /** Withdraw the request while the phone has not yet carried it out. */
  async cancelErase(userId: string, deviceId: string) {
    const d = await this.activeDevice(userId, deviceId);
    const now = new Date();
    const open = await this.prisma.remoteCommand.findMany({ where: { deviceId: d.id, type: 'WIPE_DATA', status: { in: ['PENDING', 'SENT'] } }, select: { id: true } });
    if (open.length) {
      await this.prisma.remoteCommand.updateMany({
        where: { id: { in: open.map((o) => o.id) }, status: { in: ['PENDING', 'SENT'] } }, data: { status: 'EXPIRED', completedAt: now, result: { code: 'CANCELLED_BY_GUARDIAN' } },
      });
    }
    const stillRunning = await this.prisma.remoteCommand.count({ where: { deviceId: d.id, type: 'WIPE_DATA', status: 'RECEIVED' } });
    if (stillRunning) throw new ConflictException('The phone has already started erasing; it can no longer be cancelled');
    await this.prisma.device.update({ where: { id: d.id }, data: { wipeRequestedAt: null } });
    await this.audit.record({ actorUserId: userId, familyId: d.child.familyId, action: 'ERASE_CANCELLED', entity: 'devices', entityId: d.id });
    return { cancelled: open.length };
  }
}
