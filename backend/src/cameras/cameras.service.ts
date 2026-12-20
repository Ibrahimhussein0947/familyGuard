import { BadRequestException, Inject, Injectable, Logger, NotFoundException, Optional, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { CameraEventKind } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { ImageClassifier, VISION_CLIENT } from '../ai/vision.client';
import { CreateCameraDto, UpdateCameraDto } from './cameras.dto';

const CAMERA_ACCESS_TTL_S = 3600;
const CAMERA_REFRESH_TTL_MS = 90 * 24 * 3600_000;
const MAX_CAMERAS_PER_FAMILY = 20;
const MAX_IMAGE_BYTES = 3_000_000; // a single JPEG frame; this is snapshots, not video
const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png']);
const PERSON_ALERT_COOLDOWN_MS = 10 * 60_000; // one push per camera per window, however many frames the bridge sends while someone lingers

/**
 * Home security cameras. FamilyGuard never holds a camera's stream address or login: a small bridge program the
 * parent runs on their own network talks to the camera directly (RTSP/ONVIF/etc.) and sends only a JPEG snapshot
 * here, authenticated with the camera's own rotating credential - the same shape as a paired device's.
 *
 * This is unrelated to a child's phone: a camera belongs to the family account, not to a child, and nothing here
 * can reach a child's device camera or microphone. (Asking a child's phone for a photo is a separate, consent-based feature: see src/remote-camera.) See documentation/cameras/BRIDGE.md for the bridge program.
 */
@Injectable()
export class CamerasService {
  private readonly log = new Logger('Cameras');
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly crypto: CryptoService,
    private readonly jwt: JwtService, private readonly audit: AuditService, private readonly notifications: NotificationsService,
    @Optional() @Inject(VISION_CLIENT) private readonly vision: ImageClassifier | null,
  ) {}

  private view(c: { id: string; name: string; location: string | null; aiMonitoringEnabled: boolean; status: string; lastSeenAt: Date | null }) {
    return { id: c.id, name: c.name, location: c.location, aiMonitoringEnabled: c.aiMonitoringEnabled, status: c.status, lastSeenAt: c.lastSeenAt?.toISOString() ?? null };
  }

  private eventView(e: { id: string; kind: CameraEventKind; confidence: number | null; note: string | null; reviewedAt: Date | null; imageData: Uint8Array | null; createdAt: Date }) {
    return {
      id: e.id, kind: e.kind, confidence: e.confidence, note: e.note, reviewedAt: e.reviewedAt?.toISOString() ?? null,
      hasImage: e.imageData !== null, createdAt: e.createdAt.toISOString(),
    };
  }

  // ───────── parent realm ─────────

  async create(userId: string, familyId: string, dto: CreateCameraDto) {
    await this.access.membership(userId, familyId);
    const count = await this.prisma.camera.count({ where: { familyId } });
    if (count >= MAX_CAMERAS_PER_FAMILY) throw new BadRequestException(`A family can have at most ${MAX_CAMERAS_PER_FAMILY} cameras`);
    const camera = await this.prisma.camera.create({
      data: { familyId, name: dto.name, location: dto.location, aiMonitoringEnabled: dto.aiMonitoringEnabled ?? true, createdBy: userId },
    });
    await this.audit.record({ actorUserId: userId, familyId, action: 'CAMERA_ADDED', entity: 'cameras', entityId: camera.id });
    const bundle = await this.issueCredential(camera.id, familyId);
    return { camera: this.view(camera), ...bundle };
  }

  async list(userId: string, familyId: string) {
    await this.access.membership(userId, familyId);
    const rows = await this.prisma.camera.findMany({ where: { familyId }, orderBy: { createdAt: 'asc' } });
    return rows.map((c) => this.view(c));
  }

  async update(userId: string, cameraId: string, dto: UpdateCameraDto) {
    const camera = await this.access.camera(userId, cameraId);
    const updated = await this.prisma.camera.update({
      where: { id: camera.id }, data: { name: dto.name, location: dto.location, aiMonitoringEnabled: dto.aiMonitoringEnabled },
    });
    return this.view(updated);
  }

  async remove(userId: string, cameraId: string) {
    const camera = await this.access.camera(userId, cameraId);
    await this.prisma.camera.delete({ where: { id: camera.id } }); // cascades to credentials and events
    await this.audit.record({ actorUserId: userId, familyId: camera.familyId, action: 'CAMERA_REMOVED', entity: 'cameras', entityId: camera.id });
    return { ok: true };
  }

  /** A fresh bridge credential, for first setup or when a bridge has lost its configuration. Revokes the old ones. */
  async rotateCredential(userId: string, cameraId: string) {
    const camera = await this.access.camera(userId, cameraId);
    await this.prisma.cameraCredential.updateMany({ where: { cameraId: camera.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.audit.record({ actorUserId: userId, familyId: camera.familyId, action: 'CAMERA_CREDENTIAL_ROTATED', entity: 'cameras', entityId: camera.id });
    return this.issueCredential(camera.id, camera.familyId);
  }

  async listEvents(userId: string, cameraId: string, limit = 50) {
    const camera = await this.access.camera(userId, cameraId);
    const rows = await this.prisma.cameraEvent.findMany({
      where: { cameraId: camera.id }, orderBy: { createdAt: 'desc' }, take: Math.min(Math.max(limit, 1), 200),
    });
    return rows.map((e) => this.eventView(e));
  }

  async acknowledgeEvent(userId: string, cameraId: string, eventId: string) {
    const camera = await this.access.camera(userId, cameraId);
    const r = await this.prisma.cameraEvent.updateMany({ where: { id: eventId, cameraId: camera.id }, data: { reviewedAt: new Date() } });
    if (r.count === 0) throw new NotFoundException('Not found');
    return { ok: true };
  }

  /** The snapshot itself, for the one screen that shows it. Never embedded in a list response. */
  async snapshot(userId: string, cameraId: string, eventId: string) {
    const camera = await this.access.camera(userId, cameraId);
    const e = await this.prisma.cameraEvent.findFirst({ where: { id: eventId, cameraId: camera.id } });
    if (!e || !e.imageData) throw new NotFoundException('Image no longer available');
    return { data: e.imageData, imageType: e.imageType ?? 'image/jpeg' };
  }

  // ───────── camera-bridge realm ─────────

  /** Exchanges the bridge's refresh token for a fresh pair, with reuse detection (mirrors the device flow). */
  async refresh(token: string) {
    const row = await this.prisma.cameraCredential.findUnique({ where: { tokenHash: this.crypto.sha256(token) } });
    if (!row) throw new UnauthorizedException();
    if (row.revokedAt) {
      await this.prisma.cameraCredential.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ familyId: row.familyId, action: 'CAMERA_REFRESH_REUSE_DETECTED', entity: 'camera_credentials', entityId: row.cameraId });
      throw new UnauthorizedException();
    }
    if (row.expiresAt <= new Date()) throw new UnauthorizedException();
    const next = this.crypto.token(48);
    await this.prisma.$transaction([
      this.prisma.cameraCredential.update({ where: { id: row.id }, data: { revokedAt: new Date() } }),
      this.prisma.cameraCredential.create({
        data: { cameraId: row.cameraId, tokenHash: this.crypto.sha256(next), familyId: row.familyId, expiresAt: new Date(Date.now() + CAMERA_REFRESH_TTL_MS) },
      }),
    ]);
    return { accessToken: await this.cameraAccessToken(row.cameraId), refreshToken: next, expiresIn: CAMERA_ACCESS_TTL_S };
  }

  async heartbeat(cameraId: string) {
    await this.prisma.camera.update({ where: { id: cameraId }, data: { lastSeenAt: new Date(), status: 'ONLINE' } });
    return { serverTime: new Date().toISOString() };
  }

  /**
   * One snapshot in. Classified by AI only if this server has a vision key configured AND the family has not turned
   * AI monitoring off for this camera; otherwise it is stored as UNKNOWN with a note saying why. A PERSON
   * classification tells the guardians, at most once per cooldown window; MOTION and UNKNOWN never push an alert,
   * only appear in the camera's own timeline.
   */
  async ingestSnapshot(cameraId: string, buffer: Buffer, mimeType: string) {
    if (!ALLOWED_IMAGE_TYPES.has(mimeType)) throw new BadRequestException('Only image/jpeg or image/png snapshots are accepted');
    if (buffer.length > MAX_IMAGE_BYTES) throw new BadRequestException('Snapshot is too large');
    const camera = await this.prisma.camera.findUniqueOrThrow({ where: { id: cameraId } });
    await this.prisma.camera.update({ where: { id: cameraId }, data: { lastSeenAt: new Date(), status: 'ONLINE' } });

    let kind: CameraEventKind = 'UNKNOWN';
    let confidence: number | null = null;
    let note = 'AI monitoring is off for this camera.';
    if (camera.aiMonitoringEnabled) {
      if (!this.vision) {
        note = 'This server has no AI vision key set up, so snapshots are stored but not classified.';
      } else {
        const result = await this.vision.classify(buffer.toString('base64'), mimeType);
        if (result) { kind = result.kind; confidence = result.confidence; note = result.note; }
        else note = 'The snapshot could not be classified just now.';
      }
    }

    const event = await this.prisma.cameraEvent.create({
      data: { cameraId, kind, confidence, note, imageData: Uint8Array.from(buffer), imageType: mimeType },
    });

    if (kind === 'PERSON') {
      const recent = await this.prisma.cameraEvent.findFirst({
        where: { cameraId, kind: 'PERSON', id: { not: event.id }, createdAt: { gt: new Date(Date.now() - PERSON_ALERT_COOLDOWN_MS) } },
      });
      if (!recent) {
        const label = camera.location ? `${camera.name} (${camera.location})` : camera.name;
        await this.notifications.notifyGuardians(camera.familyId, 'CAMERA_ALERT', 'Person detected',
          `${label}: ${note}`, { cameraId, eventId: event.id, kind: 'CAMERA_PERSON' });
      }
    }
    return { id: event.id, kind, confidence, note };
  }

  private async issueCredential(cameraId: string, familyId: string) {
    const refreshToken = this.crypto.token(48);
    await this.prisma.cameraCredential.create({
      data: { cameraId, tokenHash: this.crypto.sha256(refreshToken), familyId, expiresAt: new Date(Date.now() + CAMERA_REFRESH_TTL_MS) },
    });
    return { accessToken: await this.cameraAccessToken(cameraId), connectToken: refreshToken, expiresIn: CAMERA_ACCESS_TTL_S };
  }

  private cameraAccessToken(cameraId: string) {
    return this.jwt.signAsync({ sub: cameraId, typ: 'camera' }, { expiresIn: CAMERA_ACCESS_TTL_S });
  }
}
