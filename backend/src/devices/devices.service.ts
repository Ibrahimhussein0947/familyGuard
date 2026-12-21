import { BadRequestException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomInt, randomUUID } from 'node:crypto';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { CryptoService } from '../common/crypto.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SafetyService } from '../safety/safety.service';
import { CreatePairingDto, HeartbeatDto, PairDeviceDto, RemovalPinEventDto } from './devices.dto';

const PAIRING_TTL_MS = 10 * 60_000;
const RANK = { NONE: 0, ADMIN: 1, LOCKED: 2 } as const; // how hard the phone is to uninstall
const DEVICE_ACCESS_TTL_S = 3600;
const DEVICE_REFRESH_TTL_MS = 90 * 24 * 3600_000;

@Injectable()
export class DevicesService {
  private readonly log = new Logger('Devices');
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService, private readonly crypto: CryptoService,
    private readonly jwt: JwtService, private readonly audit: AuditService, private readonly notifications: NotificationsService,
    private readonly safety: SafetyService,
  ) {}

  /** Parent creates a single-use 6-digit code (valid 10 min). Only its hash is stored; older open codes are cancelled. */
  async createPairing(userId: string, childId: string, dto: CreatePairingDto) {
    const child = await this.access.child(userId, childId);
    const now = new Date();
    await this.prisma.devicePairing.updateMany({ where: { childId, usedAt: null, expiresAt: { gt: now } }, data: { expiresAt: now } });
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
      try {
        const p = await this.prisma.devicePairing.create({
          data: { childId, createdBy: userId, codeHash: this.crypto.sha256(code), expiresAt: new Date(now.getTime() + PAIRING_TTL_MS) },
        });
        await this.prisma.consentRecord.create({ data: { childId, userId, kind: 'GUARDIAN_CONSENT', policyVersion: dto.policyVersion } });
        await this.audit.record({ actorUserId: userId, familyId: child.familyId, action: 'PAIRING_CODE_CREATED', entity: 'device_pairings', entityId: p.id });
        return { code, expiresAt: p.expiresAt }; // the code is returned exactly once
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002' && !/unique/i.test((e as Error).message)) throw e; // hash collision: retry
      }
    }
    throw new BadRequestException('Could not generate a pairing code, try again');
  }

  /** Unauthenticated: the child device presents the code and its consent. */
  async pair(dto: PairDeviceDto, ip: string | null) {
    const now = new Date();
    const pairing = await this.prisma.devicePairing.findFirst({
      where: { codeHash: this.crypto.sha256(dto.code), usedAt: null, expiresAt: { gt: now } }, include: { child: true },
    });
    if (!pairing) {
      await this.audit.record({ action: 'PAIRING_FAILED', entity: 'device_pairings', ip });
      throw new BadRequestException('Invalid or expired pairing code');
    }
    const refreshToken = this.crypto.token(48);
    const device = await this.prisma.$transaction(async (tx) => {
      const claim = await tx.devicePairing.updateMany({ where: { id: pairing.id, usedAt: null }, data: { usedAt: now } });
      if (claim.count !== 1) throw new BadRequestException('Invalid or expired pairing code');
      const d = await tx.device.create({
        data: {
          childId: pairing.childId, name: dto.deviceName, model: dto.model, osVersion: dto.osVersion, appVersion: dto.appVersion,
          fcmToken: dto.fcmToken, enforcementTier: dto.enforcementTier ?? 'BASIC', lastSeenAt: now,
        },
      });
      await tx.devicePairing.update({ where: { id: pairing.id }, data: { deviceId: d.id } });
      await tx.deviceCredential.create({
        data: { deviceId: d.id, tokenHash: this.crypto.sha256(refreshToken), familyId: randomUUID(), expiresAt: new Date(now.getTime() + DEVICE_REFRESH_TTL_MS) },
      });
      await tx.consentRecord.create({
        data: { childId: pairing.childId, deviceId: d.id, kind: 'CHILD_ACKNOWLEDGEMENT', policyVersion: dto.consent.policyVersion },
      });
      return d;
    });
    const familyId = pairing.child.familyId;
    await this.notifications.notifyGuardians(familyId, 'DEVICE_PAIRED', 'New device paired',
      `${dto.deviceName} was paired to ${pairing.child.displayName}.`, { deviceId: device.id, childId: pairing.childId });
    await this.audit.record({ actorDeviceId: device.id, familyId, action: 'DEVICE_PAIRED', entity: 'devices', entityId: device.id, ip });
    return {
      deviceId: device.id, childId: pairing.childId, childName: pairing.child.displayName,
      accessToken: await this.deviceAccessToken(device.id), refreshToken, expiresIn: DEVICE_ACCESS_TTL_S,
      serverPublicKey: this.crypto.publicKeyPem, // verify command signatures with this (Ed25519)
    };
  }

  /** The child taps Allow on their own phone. One way: only the child's phone can do it, and it is recorded. */
  async allowControls(deviceId: string, ip: string | null) {
    const done = await this.prisma.device.updateMany({ where: { id: deviceId, controlsAllowedAt: null, status: 'ACTIVE' }, data: { controlsAllowedAt: new Date() } });
    if (done.count) {
      const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: { select: { familyId: true, displayName: true } } } });
      await this.audit.record({ actorDeviceId: deviceId, familyId: d.child.familyId, action: 'CONTROLS_ALLOWED', entity: 'devices', entityId: deviceId, ip });
      await this.notifications.notifyGuardians(d.child.familyId, 'SYSTEM', 'Controls allowed',
        `${d.child.displayName} allowed ${d.name} to follow your limits and rules.`, { deviceId, childId: d.childId, kind: 'CONTROLS_ALLOWED' });
    }
    return { ok: true };
  }

  /** Device refresh-token rotation with reuse detection (mirrors the parent flow). */
  async refresh(token: string) {
    const row = await this.prisma.deviceCredential.findUnique({ where: { tokenHash: this.crypto.sha256(token) }, include: { device: true } });
    if (!row) throw new UnauthorizedException();
    if (row.revokedAt) {
      await this.prisma.deviceCredential.updateMany({ where: { familyId: row.familyId, revokedAt: null }, data: { revokedAt: new Date() } });
      await this.audit.record({ actorDeviceId: row.deviceId, action: 'DEVICE_REFRESH_REUSE_DETECTED', entity: 'device_credentials', entityId: row.familyId });
      throw new UnauthorizedException();
    }
    if (row.expiresAt <= new Date() || row.device.status !== 'ACTIVE') throw new UnauthorizedException();
    const next = this.crypto.token(48);
    await this.prisma.$transaction([
      this.prisma.deviceCredential.update({ where: { id: row.id }, data: { revokedAt: new Date() } }),
      this.prisma.deviceCredential.create({
        data: { deviceId: row.deviceId, tokenHash: this.crypto.sha256(next), familyId: row.familyId, expiresAt: new Date(Date.now() + DEVICE_REFRESH_TTL_MS) },
      }),
    ]);
    return { accessToken: await this.deviceAccessToken(row.deviceId), refreshToken: next, expiresIn: DEVICE_ACCESS_TTL_S };
  }

  /** The phone's uninstall guard closed a removal screen. Guardians are told; nothing about the screen itself is sent. */
  async removalAttempt(deviceId: string) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
    await this.audit.record({ actorDeviceId: deviceId, familyId: d.child.familyId, action: 'REMOVAL_ATTEMPT_BLOCKED', entity: 'devices', entityId: deviceId });
    await this.notifications.notifyGuardians(d.child.familyId, 'RESTRICTION_FAILED', 'Tried to remove FamilyGuard',
      `${d.child.displayName} tried to remove or switch off FamilyGuard on ${d.name}. The phone stopped it.`, { deviceId, childId: d.childId, kind: 'REMOVAL_ATTEMPT' });
    return { ok: true };
  }

  async heartbeat(deviceId: string, dto: HeartbeatDto) {
    const before = await this.prisma.device.findUnique({
      where: { id: deviceId }, select: { removalProtection: true, lastSeenAt: true, lowBatteryAlertedAt: true, protectionLostAt: true, cameraConsent: true, callLogConsent: true, uninstallGuard: true },
    });
    await this.prisma.device.update({
      where: { id: deviceId },
      data: {
        lastSeenAt: new Date(), fcmToken: dto.fcmToken, enforcementTier: dto.enforcementTier, appVersion: dto.appVersion, osVersion: dto.osVersion,
        removalProtection: dto.removalProtection, uninstallGuard: dto.uninstallGuard, ...(dto.locationPermission !== undefined ? { locationPermission: dto.locationPermission } : {}),
        ...(dto.cameraConsent !== undefined ? { cameraConsent: dto.cameraConsent } : {}), ...(dto.cameraPermission !== undefined ? { cameraPermission: dto.cameraPermission } : {}),
        ...(dto.callLogConsent !== undefined ? { callLogConsent: dto.callLogConsent } : {}), ...(dto.callLogPermission !== undefined ? { callLogPermission: dto.callLogPermission } : {}),
        ...(dto.callScreeningHeld !== undefined ? { callScreeningHeld: dto.callScreeningHeld } : {}),
        ...(dto.cameraFront !== undefined ? { cameraFront: dto.cameraFront } : {}), ...(dto.cameraBack !== undefined ? { cameraBack: dto.cameraBack } : {}),
      },
    });
    // The phone reports protection on every heartbeat; losing it is the moment the app becomes removable, so tell the family now.
    if (before && dto.removalProtection && RANK[dto.removalProtection] < RANK[before.removalProtection]) {
      const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
      await this.notifications.notifyGuardians(d.child.familyId, 'RESTRICTION_FAILED', 'Removal protection turned off',
        dto.removalProtection === 'NONE'
          ? `${d.name} can now be uninstalled: removal protection was switched off. Check on ${d.child.displayName}'s phone.`
          : `Removal protection on ${d.name} was weakened.`, { deviceId, childId: d.childId, kind: 'PROTECTION_LOST' });
    }
    if (before?.uninstallGuard && dto.uninstallGuard === false) {
      const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
      await this.notifications.notifyGuardians(d.child.familyId, 'RESTRICTION_FAILED', 'Uninstall guard turned off',
        `The uninstall guard on ${d.name} was switched off. Check on ${d.child.displayName}'s phone.`, { deviceId, childId: d.childId, kind: 'GUARD_OFF' });
    }
    // The child switched the remote camera off on the phone: the guardians are told straight away, and anything still waiting is withdrawn.
    if (before?.cameraConsent && dto.cameraConsent === false) {
      const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
      await this.prisma.remoteCommand.updateMany({
        where: { deviceId, type: { in: ['CAPTURE_PHOTO', 'RECORD_VIDEO'] }, status: { in: ['PENDING', 'SENT', 'RECEIVED'] } },
        data: { status: 'EXPIRED', completedAt: new Date(), result: { code: 'CONSENT_OFF' } },
      });
      await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', 'Remote camera switched off',
        `${d.child.displayName} switched the remote camera off on ${d.name}. It stays off until they turn it back on.`, { kind: 'REMOTE_CAMERA_OFF', deviceId, childId: d.childId });
    }
    // The child switched call sharing off on the phone: the guardians are told straight away. It stays off until the child turns it back on.
    if (before?.callLogConsent && dto.callLogConsent === false) {
      const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
      await this.notifications.notifyGuardians(d.child.familyId, 'SAFETY_ALERT', 'Call sharing switched off',
        `${d.child.displayName} switched call sharing off on ${d.name}. Their calls are no longer reported until they turn it back on.`, { kind: 'CALL_LOG_OFF', deviceId, childId: d.childId });
    }
    if (before) {
      await this.safety.onHeartbeat(deviceId, before, dto).catch((e) => this.log.warn(`safety heartbeat hook failed: ${(e as Error).message}`));
    }
    if (dto.permissionsOk === false) {
      const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
      await this.notifications.notifyGuardians(d.child.familyId, 'RESTRICTION_FAILED', 'Permission turned off',
        `A required permission was turned off on ${d.name}. Restrictions may not be enforced.`, { deviceId });
    }
    return { serverTime: new Date().toISOString() };
  }

  /** The child asks to remove the app. Only tells the guardians (at most once per 10 minutes per device); they decide by removing the device. */
  async requestRemoval(deviceId: string, dto: { reason?: string }) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
    const recent = await this.prisma.notification.findFirst({
      where: { type: 'SYSTEM', createdAt: { gt: new Date(Date.now() - 10 * 60_000) }, AND: [{ data: { path: ['kind'], equals: 'REMOVAL_REQUEST' } }, { data: { path: ['deviceId'], equals: deviceId } }] },
      select: { id: true },
    });
    if (!recent) {
      await this.notifications.notifyGuardians(d.child.familyId, 'SYSTEM', `${d.child.displayName} asked to remove FamilyGuard`,
        `${d.child.displayName} asked to remove FamilyGuard from ${d.name}${dto.reason ? `: "${dto.reason}"` : '.'} Open Devices to allow it or keep protection on.`,
        { kind: 'REMOVAL_REQUEST', deviceId, childId: d.childId });
    }
    return { sent: !recent, note: recent ? 'Your parent was already asked a moment ago.' : 'Your parent was asked.' };
  }

  /**
   * The phone reports what happened with the removal password. A removal that the password allowed also unpairs the device
   * here, so the family's list matches the phone. Wrong-password alerts are sent at most once per 10 minutes per device.
   */
  async removalPinEvent(deviceId: string, dto: RemovalPinEventDto) {
    const d = await this.prisma.device.findUniqueOrThrow({ where: { id: deviceId }, include: { child: true } });
    const name = d.child.displayName;
    if (dto.event === 'REMOVED') {
      await this.prisma.$transaction([
        this.prisma.device.update({ where: { id: deviceId }, data: { status: 'UNPAIRED', fcmToken: null } }),
        this.prisma.deviceCredential.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: new Date() } }),
      ]);
      await this.audit.record({ actorUserId: null, familyId: d.child.familyId, action: 'DEVICE_REMOVED_WITH_PIN', entity: 'devices', entityId: deviceId });
      await this.notifications.notifyGuardians(d.child.familyId, 'SYSTEM', `FamilyGuard was removed from ${name}'s phone`,
        `${name} entered the removal password on ${d.name}, so FamilyGuard is being removed and the phone is no longer protected. Pair it again to restore protection.`,
        { kind: 'REMOVED_WITH_PIN', deviceId, childId: d.childId });
      return { ok: true };
    }
    const recent = await this.prisma.notification.findFirst({
      where: { type: 'SYSTEM', createdAt: { gt: new Date(Date.now() - 10 * 60_000) }, AND: [{ data: { path: ['kind'], equals: 'REMOVAL_PIN_FAILED' } }, { data: { path: ['deviceId'], equals: deviceId } }] },
      select: { id: true },
    });
    if (!recent) {
      const n = dto.attempts ?? 5;
      await this.notifications.notifyGuardians(d.child.familyId, 'SYSTEM', `Wrong removal password on ${name}'s phone`,
        `Someone entered the wrong removal password ${n} times on ${d.name}. Removal is locked for 15 minutes. FamilyGuard is still on.`,
        { kind: 'REMOVAL_PIN_FAILED', deviceId, childId: d.childId, attempts: n });
    }
    return { ok: true };
  }

  async listForChild(userId: string, childId: string) {
    await this.access.child(userId, childId);
    return this.prisma.device.findMany({
      where: { childId }, orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, model: true, osVersion: true, appVersion: true, enforcementTier: true, removalProtection: true, uninstallGuard: true, locationPermission: true, cameraConsent: true, controlsAllowedAt: true, batteryPercent: true, batteryCharging: true, status: true, lastSeenAt: true, lastSyncAt: true, createdAt: true },
    });
  }

  /** Unpair: revoke credentials; the device loses API access immediately (guard checks status). */
  async unpair(userId: string, deviceId: string) {
    const d = await this.access.device(userId, deviceId);
    await this.prisma.$transaction([
      this.prisma.device.update({ where: { id: deviceId }, data: { status: 'UNPAIRED', fcmToken: null } }),
      this.prisma.deviceCredential.updateMany({ where: { deviceId, revokedAt: null }, data: { revokedAt: new Date() } }),
    ]);
    await this.audit.record({ actorUserId: userId, familyId: d.child.familyId, action: 'DEVICE_UNPAIRED', entity: 'devices', entityId: deviceId });
    return { ok: true };
  }

  private deviceAccessToken(deviceId: string) {
    return this.jwt.signAsync({ sub: deviceId, typ: 'device' }, { expiresIn: DEVICE_ACCESS_TTL_S });
  }
}
