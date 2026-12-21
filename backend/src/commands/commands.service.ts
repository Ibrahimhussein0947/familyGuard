import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { CommandStatus, CommandType, Device, Prisma, RemoteCommand } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { PushService } from '../common/push.service';
import { minutesFromNow } from '../common/time';
import { NotificationsService } from '../notifications/notifications.service';
import { SafetyService } from '../safety/safety.service';
import { failureText, isCaptureType } from '../remote-camera/remote-camera-rules';

export const OPEN_STATUSES: CommandStatus[] = ['PENDING', 'SENT', 'RECEIVED'];
const TERMINAL: CommandStatus[] = ['EXECUTED', 'FAILED', 'EXPIRED'];
export const MAX_ATTEMPTS = 5;
const BACKOFF_MINUTES = [1, 5, 15, 60];
const DEFAULT_TTL_MIN = 24 * 60;
const MAX_TTL_MIN = 7 * 24 * 60;
const OFFLINE_AFTER_MIN = 15;
const TARGETED: CommandType[] = ['BLOCK_APPLICATION', 'UNBLOCK_APPLICATION'];
const FIND_ACTIONS: CommandType[] = ['LOCATE_NOW', 'RING_DEVICE']; // answered by a position or a sound, not a "restriction"

export interface IssueArgs {
  userId: string;
  device: Pick<Device, 'id' | 'childId' | 'fcmToken'>;
  type: CommandType;
  targetPackage?: string;
  payload?: Prisma.InputJsonObject;
  idempotencyKey?: string;
  ttlMinutes?: number;
}

/** Plain words for a command, used in notifications so a parent never reads an internal code. */
export function commandLabel(type: string, pkg?: string | null): string {
  switch (type) {
    case 'BLOCK_APPLICATION': return `blocking ${pkg ?? 'the app'}`;
    case 'UNBLOCK_APPLICATION': return `allowing ${pkg ?? 'the app'} again`;
    case 'UPDATE_SCREEN_TIME_LIMIT': return 'the new time limits';
    case 'UPDATE_BEDTIME': return 'the new bedtime and schedules';
    case 'UPDATE_WEBSITE_RULE': return 'the website rules';
    case 'UPDATE_LOCATION_SHARING': return 'the location setting';
    case 'UPDATE_TRUSTED_CONTACTS': return 'the trusted contacts list';
    case 'UPDATE_CALL_CONTROLS': return 'the call controls';
    case 'CALL_ME': return 'the call-me request';
    case 'UPDATE_REMOVAL_PIN': return 'the removal password';
    case 'UNPAIR_DEVICE': return 'unpairing';
    case 'LOCATE_NOW': return 'the request to share its location';
    case 'RING_DEVICE': return 'the request to ring';
    case 'ENABLE_LOST_MODE': return 'lost mode';
    case 'DISABLE_LOST_MODE': return 'turning lost mode off';
    case 'WIPE_DATA': return 'the erase request';
    case 'CAPTURE_PHOTO': return 'the photo request';
    case 'RECORD_VIDEO': return 'the video request';
    case 'UPDATE_REMOTE_CAMERA': return 'the remote camera setting';
    default: return type.toLowerCase().replace(/_/g, ' ');
  }
}
const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

@Injectable()
export class CommandsService {
  private readonly log = new Logger('Commands');

  constructor(
    private readonly prisma: PrismaService, private readonly crypto: CryptoService, private readonly push: PushService,
    private readonly access: AccessService, private readonly notifications: NotificationsService, private readonly audit: AuditService,
    private readonly safety: SafetyService,
  ) {}

  /**
   * Create a command for one device. Duplicate-safe (same idempotency key returns the original),
   * supersedes older open commands for the same target, signs the command, then tries to wake the device.
   * Push acceptance only moves it to SENT; EXECUTED comes solely from the device's verified acknowledgement.
   */
  async issue(a: IssueArgs): Promise<{ command: RemoteCommand; duplicate: boolean }> {
    const key = a.idempotencyKey ?? randomUUID();
    const existing = await this.prisma.remoteCommand.findUnique({ where: { deviceId_idempotencyKey: { deviceId: a.device.id, idempotencyKey: key } } });
    if (existing) return { command: existing, duplicate: true };
    if (TARGETED.includes(a.type) && !a.targetPackage) throw new BadRequestException('targetPackage is required');
    // A parent may look (usage sync) at once, but nothing is enforced on a phone until its child has allowed it.
    if (a.type !== 'REQUEST_USAGE_SYNC') {
      const dev = await this.prisma.device.findUnique({ where: { id: a.device.id }, select: { controlsAllowedAt: true } });
      if (!dev?.controlsAllowedAt) throw new ConflictException('Waiting for your child to allow controls on their phone');
    }
    const ttl = Math.min(Math.max(a.ttlMinutes ?? DEFAULT_TTL_MIN, 1), MAX_TTL_MIN);
    const now = new Date();
    const id = randomUUID();
    const expiresAt = minutesFromNow(ttl, now);
    const payload = a.payload ?? {};
    const signature = this.crypto.signJson({
      id, deviceId: a.device.id, childId: a.device.childId, type: a.type,
      targetPackage: a.targetPackage ?? null, payload, expiresAt: expiresAt.toISOString(),
    });

    try {
      const command = await this.prisma.$transaction(async (tx) => {
        const sameKind = TARGETED.includes(a.type)
          ? { type: { in: TARGETED }, targetPackage: a.targetPackage }
          : { type: a.type };
        const older = await tx.remoteCommand.findMany({
          where: { deviceId: a.device.id, status: { in: OPEN_STATUSES }, ...sameKind }, select: { id: true },
        });
        if (older.length && a.type !== 'REQUEST_USAGE_SYNC') {
          await tx.remoteCommand.updateMany({
            where: { id: { in: older.map((o) => o.id) }, status: { in: OPEN_STATUSES } },
            data: { status: 'EXPIRED', completedAt: now, result: { code: 'SUPERSEDED', by: id } },
          });
          await tx.commandExecutionLog.createMany({
            data: older.map((o) => ({ commandId: o.id, status: 'EXPIRED' as const, source: 'SERVER', detail: { code: 'SUPERSEDED', by: id } })),
          });
        }
        const c = await tx.remoteCommand.create({
          data: {
            id, deviceId: a.device.id, childId: a.device.childId, issuedBy: a.userId, type: a.type, targetPackage: a.targetPackage,
            payload, idempotencyKey: key, expiresAt, signature, nextAttemptAt: now,
          },
        });
        await tx.commandExecutionLog.create({ data: { commandId: id, status: 'PENDING', source: 'SERVER' } });
        return c;
      });
      return { command: await this.wakeDevice(command, a.device.fcmToken), duplicate: false };
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') { // concurrent request with the same key
        const winner = await this.prisma.remoteCommand.findUnique({ where: { deviceId_idempotencyKey: { deviceId: a.device.id, idempotencyKey: key } } });
        if (winner) return { command: winner, duplicate: true };
      }
      throw e;
    }
  }

  /** Try to nudge the device. Returns the command, moved to SENT only if the push provider accepted it. */
  private async wakeDevice(command: RemoteCommand, fcmToken: string | null): Promise<RemoteCommand> {
    const attempts = command.attempts + 1;
    const next = minutesFromNow(BACKOFF_MINUTES[Math.min(attempts - 1, BACKOFF_MINUTES.length - 1)]);
    const accepted = fcmToken ? await this.push.send(fcmToken, { commandId: command.id, hint: 'pending-commands' }).catch(() => false) : false;
    if (accepted) {
      const r = await this.prisma.remoteCommand.updateMany({
        where: { id: command.id, status: 'PENDING' }, data: { status: 'SENT', sentAt: new Date(), attempts, nextAttemptAt: next },
      });
      if (r.count) await this.prisma.commandExecutionLog.create({ data: { commandId: command.id, status: 'SENT', source: 'SERVER', detail: { via: 'push' } } });
    } else {
      await this.prisma.remoteCommand.updateMany({ where: { id: command.id, status: { in: ['PENDING', 'SENT'] } }, data: { attempts, nextAttemptAt: next } });
    }
    return this.prisma.remoteCommand.findUniqueOrThrow({ where: { id: command.id } });
  }

  // ───────── device side ─────────

  /** Commands the device should act on. Serving them is what moves PENDING to SENT. */
  async pendingForDevice(deviceId: string) {
    const now = new Date();
    const cmds = await this.prisma.remoteCommand.findMany({
      where: { deviceId, status: { in: OPEN_STATUSES }, expiresAt: { gt: now } }, orderBy: { createdAt: 'asc' }, take: 50,
    });
    const fresh = cmds.filter((c) => c.status === 'PENDING');
    if (fresh.length) {
      await this.prisma.remoteCommand.updateMany({
        where: { id: { in: fresh.map((c) => c.id) }, status: 'PENDING' }, data: { status: 'SENT', sentAt: now, attempts: { increment: 1 } },
      });
      await this.prisma.commandExecutionLog.createMany({ data: fresh.map((c) => ({ commandId: c.id, status: 'SENT' as const, source: 'SERVER', detail: { via: 'poll' } })) });
    }
    return cmds.map((c) => ({
      id: c.id, type: c.type, targetPackage: c.targetPackage, payload: c.payload, childId: c.childId, deviceId: c.deviceId,
      expiresAt: c.expiresAt, createdAt: c.createdAt, signature: c.signature, status: c.status === 'PENDING' ? 'SENT' : c.status,
    }));
  }

  /** Device acknowledgement. RECEIVED/EXECUTED/FAILED only; EXECUTED must carry verified=true. */
  async deviceReport(deviceId: string, commandId: string, status: CommandStatus, result?: Record<string, unknown>) {
    if (!['RECEIVED', 'EXECUTED', 'FAILED'].includes(status)) throw new BadRequestException('status must be RECEIVED, EXECUTED or FAILED');
    if (status === 'EXECUTED' && result?.verified !== true) throw new BadRequestException('EXECUTED requires result.verified = true (the device must check the effect)');
    if (status === 'FAILED' && typeof result?.code !== 'string') throw new BadRequestException('FAILED requires result.code');

    const cmd = await this.prisma.remoteCommand.findFirst({ where: { id: commandId, deviceId }, include: { device: { include: { child: true } } } });
    if (!cmd) throw new NotFoundException('Not found');
    if (cmd.status === status) return this.view(cmd); // idempotent retry from the device
    if (TERMINAL.includes(cmd.status)) throw new ConflictException({ error: `COMMAND_${cmd.status}`, message: `Command is already ${cmd.status}` });
    if (cmd.expiresAt <= new Date()) throw new ConflictException({ error: 'COMMAND_EXPIRED', message: 'Command expired; do not apply it' });
    if (status === 'RECEIVED' && cmd.status === 'RECEIVED') return this.view(cmd);

    if (status === 'EXECUTED' && isCaptureType(cmd.type) && !(await this.prisma.remoteMedia.findUnique({ where: { commandId }, select: { id: true } }))) {
      throw new BadRequestException('A photo or video request is only done once its file has been uploaded');
    }
    const terminal = status !== 'RECEIVED';
    const now = new Date();
    const upd = await this.prisma.remoteCommand.updateMany({
      where: { id: commandId, status: { in: OPEN_STATUSES } },
      data: {
        status, receivedAt: cmd.receivedAt ?? now, ...(terminal ? { completedAt: now } : {}),
        ...(result ? { result: result as Prisma.InputJsonObject } : {}),
      },
    });
    if (upd.count !== 1) throw new ConflictException('Command changed state concurrently');
    await this.prisma.commandExecutionLog.create({ data: { commandId, status, source: 'DEVICE', detail: (result ?? {}) as Prisma.InputJsonObject } });

    if (terminal && cmd.type === 'WIPE_DATA' && status === 'EXECUTED') {
      // The phone confirmed it erased FamilyGuard's data: only now is the pairing revoked (it had to stay valid to receive the request).
      await this.prisma.$transaction([
        this.prisma.device.update({ where: { id: deviceId }, data: { status: 'UNPAIRED', fcmToken: null, wipeRequestedAt: null, lostModeUntil: null, lostModeSince: null, lostModeMessage: null, lostModeContact: null, lostModeBy: null } }),
        this.prisma.deviceCredential.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: now } }),
      ]);
      await this.audit.record({ actorDeviceId: deviceId, familyId: cmd.device.child.familyId, action: 'DEVICE_ERASED', entity: 'devices', entityId: deviceId });
      await this.notifications.notifyGuardians(cmd.device.child.familyId, 'SAFETY_ALERT', `FamilyGuard erased from ${cmd.device.name}`,
        `${cmd.device.name} confirmed it erased FamilyGuard's data and was unpaired.`, { kind: 'ERASED', deviceId, childId: cmd.childId });
    } else if (terminal && isCaptureType(cmd.type)) {
      // A finished capture is announced when its file arrives (see RemoteCameraService.ingest); only a failure is announced here.
      if (status === 'FAILED') {
        await this.notifications.notifyGuardians(cmd.device.child.familyId, 'SAFETY_ALERT', cmd.type === 'CAPTURE_PHOTO' ? 'Photo could not be taken' : 'Video could not be recorded',
          `${cmd.device.name} could not do it: ${failureText(result?.code)}.`, { kind: 'REMOTE_CAMERA_FAILED', commandId, deviceId, childId: cmd.childId });
      }
    } else if (terminal && cmd.type === 'UPDATE_REMOTE_CAMERA' && status === 'EXECUTED') {
      // a setting, not a restriction: no "change applied" notification (a failure, e.g. a phone with an old app, is announced below)
    } else if (terminal && FIND_ACTIONS.includes(cmd.type)) {
      if (status === 'FAILED') {
        await this.notifications.notifyGuardians(cmd.device.child.familyId, 'SAFETY_ALERT',
          cmd.type === 'LOCATE_NOW' ? `Could not locate ${cmd.device.name}` : `Could not ring ${cmd.device.name}`,
          `${cmd.device.name} could not do it: ${String(result?.code)}.`, { kind: 'FIND_FAILED', commandId, deviceId, childId: cmd.childId });
      }
    } else if (terminal && (cmd.type === 'ENABLE_LOST_MODE' || cmd.type === 'DISABLE_LOST_MODE') && status === 'EXECUTED') {
      await this.notifications.notifyGuardians(cmd.device.child.familyId, 'SAFETY_ALERT',
        cmd.type === 'ENABLE_LOST_MODE' ? `${cmd.device.name} is showing the lost message` : `${cmd.device.name} left lost mode`,
        cmd.type === 'ENABLE_LOST_MODE' ? `${cmd.device.name} confirmed lost mode is on.` : `${cmd.device.name} confirmed lost mode is off.`,
        { kind: cmd.type === 'ENABLE_LOST_MODE' ? 'LOST_MODE_CONFIRMED' : 'LOST_MODE_OFF_CONFIRMED', commandId, deviceId, childId: cmd.childId });
    } else if (terminal && cmd.type !== 'REQUEST_USAGE_SYNC') {
      const tier = typeof result?.tier === 'string' ? result.tier : undefined;
      const what = commandLabel(cmd.type, cmd.targetPackage);
      await this.notifications.notifyGuardians(
        cmd.device.child.familyId,
        status === 'EXECUTED' ? 'RESTRICTION_APPLIED' : 'RESTRICTION_FAILED',
        status === 'EXECUTED' ? 'Change applied' : 'Change failed',
        status === 'EXECUTED'
          ? `${capitalise(what)} confirmed on ${cmd.device.name}${tier ? ` (${tier.toLowerCase()} enforcement)` : ''}.`
          : `${cmd.device.name} could not apply ${what}. Reason: ${String(result?.code)}.`,
        { commandId, deviceId, childId: cmd.childId },
      );
    }
    return this.view(await this.prisma.remoteCommand.findUniqueOrThrow({ where: { id: commandId } }));
  }

  // ───────── parent side ─────────

  async listForChild(userId: string, childId: string, status?: CommandStatus) {
    await this.access.child(userId, childId);
    const rows = await this.prisma.remoteCommand.findMany({ where: { childId, ...(status ? { status } : {}) }, orderBy: { createdAt: 'desc' }, take: 50 });
    return rows.map((c) => this.view(c));
  }

  async getForUser(userId: string, commandId: string) {
    const c = await this.prisma.remoteCommand.findUnique({ where: { id: commandId }, include: { logs: { orderBy: { createdAt: 'asc' } } } });
    if (!c) throw new NotFoundException('Not found');
    await this.access.child(userId, c.childId);
    return { ...this.view(c), logs: c.logs.map((l) => ({ status: l.status, source: l.source, detail: l.detail, at: l.createdAt })) };
  }

  /** Re-issue a FAILED or EXPIRED command as a new one. */
  async retry(userId: string, commandId: string) {
    const c = await this.prisma.remoteCommand.findUnique({ where: { id: commandId }, include: { device: true } });
    if (!c) throw new NotFoundException('Not found');
    await this.access.child(userId, c.childId);
    if (!['FAILED', 'EXPIRED'].includes(c.status)) throw new ConflictException('Only FAILED or EXPIRED commands can be retried');
    if (c.device.status !== 'ACTIVE') throw new ConflictException('Device is not active');
    const { command } = await this.issue({
      userId, device: c.device, type: c.type, targetPackage: c.targetPackage ?? undefined, payload: c.payload as Prisma.InputJsonObject,
    });
    return this.view(command);
  }

  async requestUsageSync(userId: string, deviceId: string) {
    const d = await this.access.device(userId, deviceId);
    if (d.status !== 'ACTIVE') throw new ConflictException('Device is not active');
    const { command } = await this.issue({ userId, device: d, type: 'REQUEST_USAGE_SYNC', ttlMinutes: 60 });
    return this.view(command);
  }

  /** What the parent UI shows: the honest status plus where it came from. */
  view(c: RemoteCommand) {
    const result = (c.result ?? null) as Record<string, unknown> | null;
    return {
      id: c.id, deviceId: c.deviceId, childId: c.childId, type: c.type, targetPackage: c.targetPackage, status: c.status,
      attempts: c.attempts, createdAt: c.createdAt, expiresAt: c.expiresAt, sentAt: c.sentAt, receivedAt: c.receivedAt, completedAt: c.completedAt,
      enforcementTier: typeof result?.tier === 'string' ? result.tier : null,
      failureCode: c.status === 'FAILED' || c.status === 'EXPIRED' ? (result?.code ?? null) : null,
    };
  }

  // ───────── background work (also called directly by tests) ─────────

  /** Expire stale commands, retry unacknowledged ones with backoff, flag silent devices. */
  async sweep(now = new Date()) {
    const out = { expired: 0, retried: 0, offlineNotified: 0 };

    const stale = await this.prisma.remoteCommand.findMany({
      where: { status: { in: OPEN_STATUSES }, expiresAt: { lte: now } }, include: { device: { include: { child: true } } },
    });
    for (const c of stale) {
      const r = await this.prisma.remoteCommand.updateMany({
        where: { id: c.id, status: { in: OPEN_STATUSES } },
        data: { status: 'EXPIRED', completedAt: now, result: { code: 'NOT_CONFIRMED_IN_TIME', lastStatus: c.status } },
      });
      if (!r.count) continue;
      out.expired++;
      await this.prisma.commandExecutionLog.create({ data: { commandId: c.id, status: 'EXPIRED', source: 'SERVER', detail: { lastStatus: c.status } } });
      if (isCaptureType(c.type)) {
        await this.notifications.notifyGuardians(c.device.child.familyId, 'SAFETY_ALERT', c.type === 'CAPTURE_PHOTO' ? 'Photo request not answered' : 'Video request not answered',
          `${c.device.name} did not answer the request, so it gave up after a few minutes. The phone may be off, offline or locked. You can ask again.`,
          { kind: 'REMOTE_CAMERA_UNANSWERED', commandId: c.id, deviceId: c.deviceId, childId: c.childId });
      } else if (FIND_ACTIONS.includes(c.type)) {
        await this.notifications.notifyGuardians(c.device.child.familyId, 'SAFETY_ALERT', 'Phone did not answer',
          `${c.device.name} never answered the request to ${c.type === 'LOCATE_NOW' ? 'share its location' : 'ring'}. It may be switched off or offline.`,
          { kind: 'FIND_UNANSWERED', commandId: c.id, deviceId: c.deviceId, childId: c.childId });
      } else if (c.type === 'WIPE_DATA') {
        await this.prisma.device.update({ where: { id: c.deviceId }, data: { wipeRequestedAt: null } });
        await this.notifications.notifyGuardians(c.device.child.familyId, 'SAFETY_ALERT', 'Erase request expired',
          `${c.device.name} did not connect for 7 days, so the request to erase FamilyGuard from it expired. Ask again if the phone is still missing.`,
          { kind: 'ERASE_EXPIRED', commandId: c.id, deviceId: c.deviceId, childId: c.childId });
      } else if (c.type !== 'REQUEST_USAGE_SYNC') {
        await this.notifications.notifyGuardians(c.device.child.familyId, 'RESTRICTION_FAILED', 'Change not confirmed',
          `${c.device.name} did not confirm ${commandLabel(c.type, c.targetPackage)}, so the request expired. The phone may be off or offline; try again once it is back.`, { commandId: c.id, deviceId: c.deviceId });
      }
    }

    const due = await this.prisma.remoteCommand.findMany({
      where: { status: { in: ['PENDING', 'SENT'] }, expiresAt: { gt: now }, attempts: { lt: MAX_ATTEMPTS }, nextAttemptAt: { lte: now } },
      include: { device: true }, take: 200,
    });
    for (const c of due) {
      if (c.device.status !== 'ACTIVE') continue;
      await this.wakeDevice(c, c.device.fcmToken);
      out.retried++;
    }

    const cutoff = minutesFromNow(-OFFLINE_AFTER_MIN, now);
    const silent = await this.prisma.device.findMany({ where: { status: 'ACTIVE', lastSeenAt: { lt: cutoff } }, include: { child: true } });
    for (const d of silent) {
      const recent = await this.prisma.notification.findFirst({
        where: { type: 'DEVICE_DISCONNECTED', createdAt: { gt: minutesFromNow(-360, now) }, data: { path: ['deviceId'], equals: d.id } },
      });
      if (recent) continue;
      // Where it was when it went quiet, but only when location may be shown at all (sharing on, or lost mode).
      const last = await this.safety.lastKnownSentence(d.childId, d.id, now).catch(() => null);
      await this.notifications.notifyGuardians(d.child.familyId, 'DEVICE_DISCONNECTED', 'Device offline',
        `${d.name} has not connected for over ${OFFLINE_AFTER_MIN} minutes.${d.batteryPercent !== null && d.batteryPercent <= 5 && d.batteryCharging !== true ? ` Its battery was ${d.batteryPercent}% the last time it connected, so it has probably run out.` : ''}${last ? ` ${last.text}` : ''}`,
        { deviceId: d.id, childId: d.childId, ...(last?.data ?? {}) });
      out.offlineNotified++;
    }
    if (out.expired || out.retried || out.offlineNotified) this.log.log(`sweep ${JSON.stringify(out)}`);
    return out;
  }
}
