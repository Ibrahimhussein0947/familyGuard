import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AccessService } from '../common/access.service';
import { AuditService } from '../common/audit.service';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';

const WAIT_MS = 24 * 3600_000;

/**
 * For a parent who cannot unpair (lost phone, locked out): an admin may ask for a child's phone to be released. Nothing happens
 * for 24 hours, every guardian is told at once, and any of them can cancel. It only releases; staff learn nothing about the child.
 */
@Injectable()
export class ReleaseService {
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService,
    private readonly audit: AuditService, private readonly notifications: NotificationsService,
  ) {}

  async request(adminId: string, familyId: string, deviceId: string, requesterEmail: string, checked: string, ip: string | null) {
    const device = await this.prisma.device.findFirst({ where: { id: deviceId, child: { familyId } }, include: { child: true } });
    if (!device) throw new NotFoundException('No such phone in this family');
    if (device.status !== 'ACTIVE') throw new BadRequestException('This phone is not paired');
    const email = requesterEmail.trim().toLowerCase();
    const guardian = await this.prisma.familyMember.findFirst({ where: { familyId, user: { email } } });
    if (!guardian) throw new BadRequestException('That email is not a parent of this family');
    if (await this.prisma.deviceRelease.findFirst({ where: { deviceId, status: 'PENDING' } })) throw new ConflictException('A release is already waiting for this phone');
    const releaseAt = new Date(Date.now() + WAIT_MS);
    const row = await this.prisma.deviceRelease.create({ data: { deviceId, familyId, requestedById: adminId, requesterEmail: email, checked, releaseAt } });
    await this.audit.record({ actorUserId: adminId, familyId, action: 'ADMIN_RELEASE_REQUESTED', entity: 'devices', entityId: deviceId, metadata: { checked }, ip });
    await this.notifications.notifyGuardians(familyId, 'SAFETY_ALERT', 'FamilyGuard support will release a phone',
      `Support was asked to release ${device.name} (${device.child.displayName}). It happens in 24 hours. If you did not ask for this, open the app and cancel it.`,
      { kind: 'RELEASE_PENDING', deviceId, childId: device.childId });
    return { id: row.id, releaseAt };
  }

  /** Guardians see what is waiting on their family. */
  async pendingForGuardian(userId: string, familyId: string) {
    await this.access.membership(userId, familyId);
    return this.pending(familyId);
  }

  async pending(familyId: string) {
    const rows = await this.prisma.deviceRelease.findMany({
      where: { familyId, status: 'PENDING', device: { status: 'ACTIVE' } }, orderBy: { releaseAt: 'asc' },
      select: { id: true, deviceId: true, releaseAt: true, device: { select: { name: true, child: { select: { displayName: true } } } } },
    });
    return rows.map((r) => ({ id: r.id, deviceId: r.deviceId, releaseAt: r.releaseAt, deviceName: r.device.name, childName: r.device.child.displayName }));
  }

  async cancelByGuardian(userId: string, releaseId: string) {
    const row = await this.prisma.deviceRelease.findFirst({ where: { id: releaseId, device: { child: { family: { members: { some: { userId } } } } } } });
    if (!row) throw new NotFoundException('Not found');
    return this.cancel(row, userId, 'DEVICE_RELEASE_CANCELLED', null);
  }

  async cancelByAdmin(adminId: string, releaseId: string, ip: string | null) {
    const row = await this.prisma.deviceRelease.findUnique({ where: { id: releaseId } });
    if (!row) throw new NotFoundException('Not found');
    return this.cancel(row, adminId, 'ADMIN_RELEASE_CANCELLED', ip);
  }

  private async cancel(row: { id: string; familyId: string; deviceId: string }, actorId: string, action: string, ip: string | null) {
    const { count } = await this.prisma.deviceRelease.updateMany({ where: { id: row.id, status: 'PENDING' }, data: { status: 'CANCELLED', endedAt: new Date(), endedById: actorId } });
    if (!count) throw new ConflictException('This release has already ended');
    await this.audit.record({ actorUserId: actorId, familyId: row.familyId, action, entity: 'devices', entityId: row.deviceId, ip });
    await this.notifications.notifyGuardians(row.familyId, 'SYSTEM', 'Phone release cancelled', 'The phone stays protected.', { kind: 'RELEASE_CANCELLED', deviceId: row.deviceId });
    return { ok: true };
  }

  @Cron('*/5 * * * *')
  async cron() {
    if (process.env.FG_DISABLE_JOBS === '1') return;
    await this.releaseDue();
  }

  /** Releases every phone whose 24 hours are over. The phone lifts its protection when it next reaches the server. */
  async releaseDue(now = new Date()) {
    const due = await this.prisma.deviceRelease.findMany({ where: { status: 'PENDING', releaseAt: { lte: now } }, include: { device: true } });
    for (const r of due) {
      // claimed first, so a cancel that arrived meanwhile wins and two servers never both release
      const { count } = await this.prisma.deviceRelease.updateMany({ where: { id: r.id, status: 'PENDING' }, data: { status: 'RELEASED', endedAt: now } });
      if (!count || r.device.status !== 'ACTIVE') continue;
      await this.prisma.$transaction([
        this.prisma.device.update({ where: { id: r.deviceId }, data: { status: 'UNPAIRED', fcmToken: null } }),
        this.prisma.deviceCredential.updateMany({ where: { deviceId: r.deviceId, revokedAt: null }, data: { revokedAt: now } }),
      ]);
      await this.audit.record({ actorUserId: r.requestedById, familyId: r.familyId, action: 'ADMIN_RELEASE_DONE', entity: 'devices', entityId: r.deviceId });
      await this.notifications.notifyGuardians(r.familyId, 'SAFETY_ALERT', 'Phone released by support',
        `${r.device.name} is no longer protected. Pair it again from the Devices screen if you want to.`, { kind: 'RELEASE_DONE', deviceId: r.deviceId });
    }
  }
}
