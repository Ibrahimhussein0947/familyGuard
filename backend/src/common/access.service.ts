import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * Centralised authorization: a user may touch a family, child or device only through family
 * membership. Unknown AND forbidden both return 404 so ids cannot be probed.
 */
@Injectable()
export class AccessService {
  constructor(private readonly prisma: PrismaService) {}

  async membership(userId: string, familyId: string) {
    const m = await this.prisma.familyMember.findUnique({ where: { familyId_userId: { familyId, userId } } });
    if (!m) throw new NotFoundException('Not found');
    return m;
  }

  async family(userId: string, familyId: string) {
    await this.membership(userId, familyId);
    return this.prisma.familyAccount.findUniqueOrThrow({ where: { id: familyId } });
  }

  async child(userId: string, childId: string) {
    const child = await this.prisma.childProfile.findFirst({
      where: { id: childId, family: { members: { some: { userId } } } },
    });
    if (!child) throw new NotFoundException('Not found');
    return child;
  }

  async device(userId: string, deviceId: string) {
    const device = await this.prisma.device.findFirst({
      where: { id: deviceId, child: { family: { members: { some: { userId } } } } },
      include: { child: true },
    });
    if (!device) throw new NotFoundException('Not found');
    return device;
  }

  async camera(userId: string, cameraId: string) {
    const camera = await this.prisma.camera.findFirst({
      where: { id: cameraId, family: { members: { some: { userId } } } },
    });
    if (!camera) throw new NotFoundException('Not found');
    return camera;
  }

  async requireOwner(userId: string, familyId: string) {
    const m = await this.membership(userId, familyId);
    if (m.role !== 'OWNER') throw new ForbiddenException('Only the family owner can do this');
  }

  async guardianIds(familyId: string): Promise<string[]> {
    const rows = await this.prisma.familyMember.findMany({ where: { familyId }, select: { userId: true } });
    return rows.map((r) => r.userId);
  }

  /** Timezone of the family owner, used to define "today" for grants and reports. */
  async familyTimezone(familyId: string): Promise<string> {
    const f = await this.prisma.familyAccount.findUnique({ where: { id: familyId }, include: { owner: { select: { timezone: true } } } });
    return f?.owner.timezone ?? 'UTC';
  }
}
