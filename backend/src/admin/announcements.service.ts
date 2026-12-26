import { BadRequestException, Inject, Injectable, Logger, Optional, ServiceUnavailableException } from '@nestjs/common';
import { AuditService } from '../common/audit.service';
import { MAILER, Mailer } from '../common/mail.client';
import { PrismaService } from '../common/prisma.service';
import { PushService } from '../common/push.service';
import { NotificationsService } from '../notifications/notifications.service';
import { AnnouncementDto } from './announcements.dto';

/** A message from the administrator to everybody: in the parent app, on child phones, and to parents by email. */
@Injectable()
export class AnnouncementsService {
  private readonly log = new Logger('Announcements');

  constructor(
    private readonly prisma: PrismaService, private readonly notifications: NotificationsService,
    private readonly push: PushService, private readonly audit: AuditService,
    @Optional() @Inject(MAILER) private readonly mail: Mailer | null,
  ) {}

  private parents() { return this.prisma.user.findMany({ where: { role: 'PARENT', status: 'ACTIVE' }, select: { id: true, email: true } }); }
  private childPhones() { return this.prisma.device.count({ where: { status: 'ACTIVE' } }); }

  async list() {
    const [items, parents, childPhones] = await Promise.all([
      this.prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 50, omit: { createdBy: true } }),
      this.parents(), this.childPhones(),
    ]);
    return { items, parents: parents.length, childPhones, emailReady: !!this.mail, pushReady: this.push.configured };
  }

  async send(adminId: string, dto: AnnouncementDto, ip: string | null) {
    const toParents = dto.audience !== 'CHILDREN';
    const toChildren = dto.audience !== 'PARENTS';
    if (!dto.byApp && !dto.byEmail) throw new BadRequestException('Choose the app alert, email, or both.');
    if (dto.byEmail && !toParents) throw new BadRequestException('Children have no email address. Choose the app alert.');
    if (dto.byEmail && !this.mail) throw new ServiceUnavailableException('Email is not set up on this server.');

    const parents = toParents ? await this.parents() : [];
    const row = await this.prisma.announcement.create({
      data: {
        title: dto.title, body: dto.body, audience: dto.audience, byApp: dto.byApp, byEmail: dto.byEmail,
        parents: parents.length, childPhones: toChildren && dto.byApp ? await this.childPhones() : 0, createdBy: adminId,
      },
    });
    await this.audit.record({ actorUserId: adminId, action: 'ADMIN_ANNOUNCEMENT_SENT', entity: 'announcements', entityId: row.id, metadata: { reason: `${dto.audience}: ${dto.title}` }, ip });
    // child phones read it with their rules; parents get a stored notification and, when set up, a phone alert
    if (dto.byApp && parents.length) await this.notifications.notifyMany(parents.map((p) => p.id), 'SYSTEM', dto.title, dto.body, { kind: 'ANNOUNCEMENT' });
    if (dto.byEmail) void this.email(row.id, this.mail!, parents.map((p) => p.email), dto.title, dto.body);
    return { id: row.id, parents: row.parents, childPhones: row.childPhones };
  }

  /** One message each, so nobody sees another family's address. Runs after the reply; the counts show how far it got. */
  private async email(id: string, mail: Mailer, addresses: string[], title: string, body: string) {
    for (const to of addresses) {
      try {
        const ok = await mail.send(to, title, body);
        await this.prisma.announcement.update({ where: { id }, data: ok ? { emailsSent: { increment: 1 } } : { emailsFailed: { increment: 1 } } });
      } catch (e) { this.log.warn(`announcement email failed: ${(e as Error).message}`); }
    }
  }
}
