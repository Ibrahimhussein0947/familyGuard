import { BadRequestException, ConflictException, GoneException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { CommandsService, OPEN_STATUSES } from '../commands/commands.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CaptureDto, UploadMetaDto } from './remote-camera.dto';
import { MediaCrypto } from './media-crypto';
import {
  ABSOLUTE_MAX_VIDEO_SECONDS, blockers, CAPTURE_TYPES, clampSeconds, COMMAND_TTL_MIN, commandTypeFor, facingAvailable, failureText, FAMILY_QUOTA_BYTES,
  isCaptureType, MAX_PHOTO_BYTES, MAX_REQUESTS_PER_HOUR, MAX_VIDEO_BYTES, ONLINE_WITHIN_MS, sniffMedia,
} from './remote-camera-rules';

const DAY = 24 * 3600_000;
const DEFAULTS = { enabled: false, maxVideoSeconds: 15, retentionDays: 30 };

/**
 * Remote camera. Each request is a signed, short-lived command the phone checks and then carries out in plain sight (a full-screen notice
 * and the system camera indicator). Nothing is ever silent toward the child: they can read a history on the phone and switch the feature
 * off there at any time, which tells the guardians. Every request is audited. Files are stored encrypted and deleted after a set time.
 */
@Injectable()
export class RemoteCameraService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly commands: CommandsService,
    private readonly audit: AuditService, private readonly notifications: NotificationsService, private readonly crypto: MediaCrypto,
  ) {}

  private async activeDevice(userId: string, deviceId: string) {
    const d = await this.access.device(userId, deviceId); // 404 for anyone outside the family
    if (d.status !== 'ACTIVE') throw new ConflictException('This phone is no longer paired');
    return d;
  }

  private settingsFor(childId: string) {
    return this.prisma.remoteCameraSettings.findUnique({ where: { childId } });
  }

  private mediaView(m: { id: string; kind: string; facing: string; mimeType: string; sizeBytes: number; durationMs: number | null; createdAt: Date; viewedAt: Date | null; expiresAt: Date }) {
    return {
      id: m.id, kind: m.kind, facing: m.facing, mimeType: m.mimeType, sizeBytes: m.sizeBytes, durationMs: m.durationMs,
      createdAt: m.createdAt.toISOString(), viewedAt: m.viewedAt?.toISOString() ?? null, expiresAt: m.expiresAt.toISOString(),
    };
  }

  /** Everything the Remote Camera screen needs in one call. */
  async status(userId: string, deviceId: string) {
    const d = await this.access.device(userId, deviceId);
    const now = new Date();
    const settings = await this.settingsFor(d.childId);
    const set = settings ?? { ...DEFAULTS, childId: d.childId };
    const [recent, usedThisHour] = await Promise.all([
      this.prisma.remoteCommand.findMany({ where: { deviceId, type: { in: [...CAPTURE_TYPES] } }, orderBy: { createdAt: 'desc' }, take: 10 }),
      this.prisma.remoteCommand.count({ where: { deviceId, type: { in: [...CAPTURE_TYPES] }, createdAt: { gt: new Date(now.getTime() - 3600_000) } } }),
    ]);
    const files = await this.prisma.remoteMedia.findMany({ where: { commandId: { in: recent.map((c) => c.id) } }, select: { id: true, commandId: true } });
    const byCommand = new Map(files.map((f) => [f.commandId, f.id]));
    const online = d.lastSeenAt !== null && now.getTime() - d.lastSeenAt.getTime() < ONLINE_WITHIN_MS;
    const problems = blockers(settings, d, d.child.displayName);
    return {
      device: { id: d.id, name: d.name, status: d.status, online, lastSeenAt: d.lastSeenAt, appVersion: d.appVersion },
      child: { id: d.childId, name: d.child.displayName },
      settings: { enabled: set.enabled, maxVideoSeconds: set.maxVideoSeconds, retentionDays: set.retentionDays },
      phone: { allowed: d.cameraConsent, permission: d.cameraPermission, front: d.cameraFront, back: d.cameraBack },
      ready: problems.length === 0,
      blockers: problems,
      offlineNote: online ? null : `${d.name} has not been in touch for a few minutes. A request waits up to ${COMMAND_TTL_MIN} minutes for it to come back, then gives up.`,
      requestsLeftThisHour: Math.max(MAX_REQUESTS_PER_HOUR - usedThisHour, 0),
      limits: { absoluteMaxVideoSeconds: ABSOLUTE_MAX_VIDEO_SECONDS },
      recent: recent.map((c) => {
        const v = this.commands.view(c);
        const p = (c.payload ?? {}) as { kind?: string; facing?: string; seconds?: number };
        return {
          id: c.id, kind: c.type === 'CAPTURE_PHOTO' ? 'PHOTO' : 'VIDEO', facing: p.facing ?? null, seconds: p.seconds ?? null, status: v.status, createdAt: v.createdAt,
          failureCode: v.failureCode, failureText: v.failureCode ? failureText(v.failureCode) : null, mediaId: byCommand.get(c.id) ?? null,
        };
      }),
    };
  }

  async request(userId: string, deviceId: string, dto: CaptureDto) {
    const d = await this.activeDevice(userId, deviceId);
    const settings = await this.settingsFor(d.childId);
    const problems = blockers(settings, d, d.child.displayName);
    if (problems.length) throw new ConflictException({ error: problems[0].code, message: problems[0].text, blockers: problems });
    if (!facingAvailable(d, dto.facing)) {
      throw new ConflictException({ error: dto.facing === 'FRONT' ? 'NO_FRONT_CAMERA' : 'NO_BACK_CAMERA', message: `This phone did not report a ${dto.facing === 'FRONT' ? 'front' : 'back'} camera.` });
    }
    const type = commandTypeFor(dto.kind);
    const open = await this.prisma.remoteCommand.findFirst({ where: { deviceId: d.id, type: { in: [...CAPTURE_TYPES] }, status: { in: OPEN_STATUSES } } });
    if (open) throw new ConflictException({ error: 'ALREADY_IN_PROGRESS', message: 'A photo or video is already being taken on this phone. Wait for it to finish, or cancel it.' });
    const used = await this.prisma.remoteCommand.count({ where: { deviceId: d.id, type: { in: [...CAPTURE_TYPES] }, createdAt: { gt: new Date(Date.now() - 3600_000) } } });
    if (used >= MAX_REQUESTS_PER_HOUR) throw new HttpException({ error: 'TOO_MANY_REQUESTS', message: `At most ${MAX_REQUESTS_PER_HOUR} requests an hour for one phone. Try again later.` }, HttpStatus.TOO_MANY_REQUESTS);

    const me = await this.prisma.parentProfile.findUnique({ where: { userId }, select: { displayName: true } });
    const seconds = dto.kind === 'VIDEO' ? clampSeconds(dto.seconds, settings?.maxVideoSeconds ?? DEFAULTS.maxVideoSeconds) : undefined;
    const payload: Prisma.InputJsonObject = { kind: dto.kind, facing: dto.facing, ...(seconds ? { seconds } : {}), requestedBy: me?.displayName ?? 'A guardian' };
    const familyId = d.child.familyId;
    await this.audit.record({
      actorUserId: userId, familyId, action: dto.kind === 'PHOTO' ? 'REMOTE_PHOTO_REQUESTED' : 'REMOTE_VIDEO_REQUESTED', entity: 'devices', entityId: d.id,
      metadata: { facing: dto.facing, ...(seconds ? { seconds } : {}) },
    });
    const { command } = await this.commands.issue({ userId, device: d, type, payload, ttlMinutes: COMMAND_TTL_MIN });
    // Every other guardian is told, so one guardian cannot use this without the others knowing.
    const others = (await this.access.guardianIds(familyId)).filter((g) => g !== userId);
    const word = dto.kind === 'PHOTO' ? 'a photo' : 'a video';
    for (const g of others) {
      await this.notifications.create(g, 'SAFETY_ALERT', 'Remote camera used', `${me?.displayName ?? 'A guardian'} asked ${d.child.displayName}'s phone for ${word}. ${d.child.displayName} can see this on the phone.`,
        { kind: 'REMOTE_CAMERA_REQUESTED', deviceId: d.id, childId: d.childId, commandId: command.id });
    }
    return { ...this.commands.view(command), online: d.lastSeenAt !== null && Date.now() - d.lastSeenAt.getTime() < ONLINE_WITHIN_MS };
  }

  /** Withdraw a request the phone has not finished. A photo already being taken cannot be taken back, but its file can be deleted. */
  async cancel(userId: string, commandId: string) {
    const c = await this.prisma.remoteCommand.findUnique({ where: { id: commandId } });
    if (!c || !isCaptureType(c.type)) throw new NotFoundException('Not found');
    await this.access.child(userId, c.childId);
    const r = await this.prisma.remoteCommand.updateMany({
      where: { id: c.id, status: { in: OPEN_STATUSES } }, data: { status: 'EXPIRED', completedAt: new Date(), result: { code: 'CANCELLED_BY_GUARDIAN' } },
    });
    if (r.count) await this.prisma.commandExecutionLog.create({ data: { commandId: c.id, status: 'EXPIRED', source: 'SERVER', detail: { code: 'CANCELLED_BY_GUARDIAN' } } });
    return { cancelled: r.count };
  }

  async list(userId: string, deviceId: string, limit = 30) {
    const d = await this.access.device(userId, deviceId);
    const rows = await this.prisma.remoteMedia.findMany({
      where: { deviceId: d.id, expiresAt: { gt: new Date() } }, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(limit, 1), 100),
      select: { id: true, kind: true, facing: true, mimeType: true, sizeBytes: true, durationMs: true, createdAt: true, viewedAt: true, expiresAt: true },
    });
    return rows.map((m) => this.mediaView(m));
  }

  /** The decrypted file. Only a guardian of the child's family can read it; the first read is recorded. */
  async file(userId: string, mediaId: string) {
    const m = await this.prisma.remoteMedia.findUnique({ where: { id: mediaId } });
    if (!m) throw new NotFoundException('Not found');
    const child = await this.access.child(userId, m.childId);
    if (m.expiresAt <= new Date()) throw new GoneException('This file was deleted automatically after its retention time');
    let plain: Buffer;
    try { plain = this.crypto.open(m.data, m.id); } catch { throw new GoneException('This file can no longer be read'); }
    if (!m.viewedAt) {
      await this.prisma.remoteMedia.update({ where: { id: m.id }, data: { viewedAt: new Date() } });
      await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'REMOTE_MEDIA_VIEWED', entity: 'remote_media', entityId: m.id });
    }
    return { data: plain, mime: m.mimeType, kind: m.kind, createdAt: m.createdAt };
  }

  async remove(userId: string, mediaId: string) {
    const m = await this.prisma.remoteMedia.findUnique({ where: { id: mediaId }, select: { id: true, childId: true } });
    if (!m) throw new NotFoundException('Not found');
    const child = await this.access.child(userId, m.childId);
    await this.prisma.remoteMedia.delete({ where: { id: m.id } });
    await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'REMOTE_MEDIA_DELETED', entity: 'remote_media', entityId: m.id });
    return { ok: true };
  }

  // ───────── device side ─────────

  /**
   * The phone uploads the file for a command it received. The server checks the command is the phone's own, still open and a capture, that
   * the guardian has not switched the feature off meanwhile, what the bytes really are, and that they match the checksum the phone sent.
   */
  async ingest(deviceId: string, commandId: string, file: { buffer: Buffer } | undefined, meta: UploadMetaDto) {
    if (!file?.buffer?.length) throw new BadRequestException('No file uploaded');
    const cmd = await this.prisma.remoteCommand.findFirst({ where: { id: commandId, deviceId }, include: { device: { include: { child: true } } } });
    if (!cmd || !isCaptureType(cmd.type)) throw new NotFoundException('Not found');
    const existing = await this.prisma.remoteMedia.findUnique({ where: { commandId }, select: { id: true, sha256: true } });
    if (existing) {
      if (existing.sha256 === meta.sha256) return { id: existing.id, duplicate: true }; // the phone retried after a lost answer
      throw new ConflictException('A file was already received for this request');
    }
    if (!['SENT', 'RECEIVED'].includes(cmd.status) || cmd.expiresAt <= new Date()) throw new ConflictException({ error: 'COMMAND_NOT_OPEN', message: 'This request is no longer open; discard the file' });
    const settings = await this.settingsFor(cmd.childId);
    if (!settings?.enabled) throw new ConflictException({ error: 'FEATURE_OFF', message: 'A guardian turned the remote camera off; discard the file' });

    const buf = file.buffer;
    const seen = sniffMedia(buf);
    const wantKind = cmd.type === 'CAPTURE_PHOTO' ? 'PHOTO' : 'VIDEO';
    if (!seen || seen.kind !== wantKind) throw new BadRequestException(`The file is not a ${wantKind === 'PHOTO' ? 'JPEG photo' : 'MP4 video'}`);
    if (buf.length > (wantKind === 'PHOTO' ? MAX_PHOTO_BYTES : MAX_VIDEO_BYTES)) throw new BadRequestException('The file is too large');
    if (createHash('sha256').update(buf).digest('hex') !== meta.sha256) throw new BadRequestException('The file does not match its checksum; it was damaged in transit. Send it again.');

    const familyId = cmd.device.child.familyId;
    await this.makeRoom(familyId, buf.length);
    const id = randomUUID();
    const now = new Date();
    const payload = (cmd.payload ?? {}) as { facing?: string };
    await this.prisma.remoteMedia.create({
      data: {
        id, deviceId, childId: cmd.childId, commandId, requestedBy: cmd.issuedBy, kind: wantKind, facing: payload.facing === 'BACK' ? 'BACK' : 'FRONT',
        mimeType: seen.mime, sizeBytes: buf.length, durationMs: wantKind === 'VIDEO' ? meta.durationMs ?? null : null, sha256: meta.sha256,
        data: new Uint8Array(this.crypto.seal(buf, id)), expiresAt: new Date(now.getTime() + (settings.retentionDays ?? DEFAULTS.retentionDays) * DAY),
      },
    });
    await this.audit.record({ actorDeviceId: deviceId, familyId, action: 'REMOTE_MEDIA_RECEIVED', entity: 'remote_media', entityId: id, metadata: { kind: wantKind, bytes: buf.length } });
    const name = cmd.device.child.displayName;
    await this.notifications.notifyGuardians(familyId, 'SAFETY_ALERT', wantKind === 'PHOTO' ? `New photo from ${name}'s phone` : `New video from ${name}'s phone`,
      `${name}'s phone sent ${wantKind === 'PHOTO' ? 'the photo' : 'the video'} you asked for. It is kept for ${settings.retentionDays} days.`,
      { kind: 'REMOTE_MEDIA', mediaId: id, deviceId, childId: cmd.childId, commandId });
    return { id, duplicate: false };
  }

  /** Keeps one family's stored media under a fixed size by deleting its oldest files first. */
  private async makeRoom(familyId: string, incoming: number) {
    const rows = await this.prisma.remoteMedia.findMany({ where: { child: { familyId } }, select: { id: true, sizeBytes: true }, orderBy: { createdAt: 'asc' } });
    let total = rows.reduce((n, r) => n + r.sizeBytes, 0) + incoming;
    const drop: string[] = [];
    for (const r of rows) {
      if (total <= FAMILY_QUOTA_BYTES) break;
      drop.push(r.id); total -= r.sizeBytes;
    }
    if (drop.length) await this.prisma.remoteMedia.deleteMany({ where: { id: { in: drop } } });
  }

  /** Called by the retention job. */
  async deleteExpired(now = new Date()) {
    return (await this.prisma.remoteMedia.deleteMany({ where: { expiresAt: { lte: now } } })).count;
  }
}
