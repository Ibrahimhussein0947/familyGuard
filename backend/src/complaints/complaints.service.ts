import { BadRequestException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { ComplaintStatus, Prisma } from '@prisma/client';
import { AuditService } from '../common/audit.service';
import { AuthDevice, AuthUser } from '../common/guards';
import { PrismaService } from '../common/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AnswerDto, ComplaintDto } from './complaints.dto';
import { StaffAlertService } from './staff-alert.service';

const MAX_OPEN = 5;
const PAGE_SIZE = 25;
const OWN = { id: true, category: true, message: true, status: true, reply: true, repliedAt: true, createdAt: true } as const;

/**
 * A sender sees only their own complaints. A child's complaint is never shown to the parents: it may be about them.
 * Staff see the text and who sent it, and nothing else about the family (that still needs the parent's Support access).
 */
@Injectable()
export class ComplaintsService {
  constructor(private readonly prisma: PrismaService, private readonly audit: AuditService, private readonly notifications: NotificationsService, private readonly staff: StaffAlertService) {}

  private flag(category: string, who: string) {
    if (category === 'SAFETY') void this.staff.send(`FamilyGuard: a safety complaint was just sent by a ${who}. Open the admin panel.`);
  }

  private async limit(where: Prisma.ComplaintWhereInput) {
    if ((await this.prisma.complaint.count({ where: { ...where, status: 'OPEN' } })) >= MAX_OPEN) {
      throw new HttpException('You already have 5 messages waiting for an answer.', 429);
    }
  }

  async fromParent(userId: string, dto: ComplaintDto) {
    const membership = await this.prisma.familyMember.findFirst({ where: { userId }, orderBy: { createdAt: 'asc' } });
    if (!membership) throw new BadRequestException('This account has no family');
    await this.limit({ userId });
    const made = await this.prisma.complaint.create({ data: { familyId: membership.familyId, userId, category: dto.category, message: dto.message.trim() }, select: OWN });
    this.flag(dto.category, 'parent');
    return made;
  }

  async fromChild(device: AuthDevice, dto: ComplaintDto) {
    await this.limit({ childId: device.childId });
    const made = await this.prisma.complaint.create({ data: { familyId: device.familyId, childId: device.childId, category: dto.category, message: dto.message.trim() }, select: OWN });
    this.flag(dto.category, 'child');
    return made;
  }

  mine(where: { userId: string } | { childId: string }) {
    return this.prisma.complaint.findMany({ where, orderBy: { createdAt: 'desc' }, take: 20, select: OWN });
  }

  /** Waiting ones first, safety before the rest. */
  async list(page = 1, status?: ComplaintStatus) {
    const where: Prisma.ComplaintWhereInput = status ? { status } : {};
    const [total, rows] = await Promise.all([
      this.prisma.complaint.count({ where }),
      this.prisma.complaint.findMany({
        where, orderBy: [{ status: 'asc' }, { category: 'asc' }, { createdAt: 'desc' }], skip: (page - 1) * PAGE_SIZE, take: PAGE_SIZE,
        select: { ...OWN, familyId: true, user: { select: { email: true } }, child: { select: { displayName: true } }, family: { select: { name: true } } },
      }),
    ]);
    return {
      total, page, pageSize: PAGE_SIZE,
      items: rows.map(({ user, child, family, ...c }) => ({ ...c, familyName: family.name, from: user ? user.email : `${child!.displayName} (child)` })),
    };
  }

  async answer(actor: AuthUser, id: string, dto: AnswerDto, ip: string | null) {
    const c = await this.prisma.complaint.findUnique({ where: { id }, select: { userId: true, familyId: true } });
    if (!c) throw new NotFoundException('No such complaint');
    await this.prisma.complaint.update({ where: { id }, data: { reply: dto.reply.trim(), repliedAt: new Date(), status: dto.resolve ? 'RESOLVED' : 'ANSWERED' } });
    // the text stays out of the audit log and the notification; a child reads the answer on their own phone
    await this.audit.record({ actorUserId: actor.id, familyId: c.familyId, action: 'ADMIN_COMPLAINT_ANSWERED', entity: 'complaints', entityId: id, ip });
    if (c.userId) await this.notifications.create(c.userId, 'SYSTEM', 'Support answered you', 'Open Settings, then Help and complaints, to read it.', { kind: 'COMPLAINT_ANSWERED' });
    return { ok: true };
  }
}
