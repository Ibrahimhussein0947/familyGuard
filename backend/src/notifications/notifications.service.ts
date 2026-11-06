import { Injectable, Logger } from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { PushService } from '../common/push.service';

const MAX_TOKENS_PER_USER = 10;

@Injectable()
export class NotificationsService {
  private readonly log = new Logger('Notifications');

  constructor(private readonly prisma: PrismaService, private readonly access: AccessService, private readonly push: PushService) {}

  async create(userId: string, type: NotificationType, title: string, body: string, data?: Prisma.InputJsonValue) {
    const n = await this.prisma.notification.create({ data: { userId, type, title, body, data } });
    this.pushTo([userId], type, title, body, data);
    return n;
  }

  async notifyGuardians(familyId: string, type: NotificationType, title: string, body: string, data?: Prisma.InputJsonValue) {
    const ids = await this.access.guardianIds(familyId);
    await this.prisma.notification.createMany({ data: ids.map((userId) => ({ userId, type, title, body, data })) });
    this.pushTo(ids, type, title, body, data);
  }

  /**
   * Best-effort phone alert. The stored notification is the record; push only tells the parent to look.
   * Never awaited by callers and never throws: a push problem must not fail a command acknowledgement.
   */
  private pushTo(userIds: string[], type: NotificationType, title: string, body: string, data?: Prisma.InputJsonValue) {
    void (async () => {
      const tokens = await this.prisma.parentPushToken.findMany({ where: { userId: { in: userIds } } });
      if (!tokens.length) return;
      const strData: Record<string, string> = { type };
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        for (const [k, v] of Object.entries(data)) if (v !== null && v !== undefined) strData[k] = String(v);
      }
      await Promise.all(tokens.map(async (t) => {
        const r = await this.push.notify(t.token, title, body, strData);
        if (r === 'INVALID_TOKEN') await this.prisma.parentPushToken.deleteMany({ where: { id: t.id } }); // app uninstalled or token rotated
      }));
    })().catch((e) => this.log.warn(`push fan-out failed: ${(e as Error).message}`));
  }

  async registerToken(userId: string, token: string, platform = 'android') {
    await this.prisma.parentPushToken.upsert({
      where: { token }, create: { userId, token, platform }, update: { userId, platform, lastSeenAt: new Date() },
    });
    // Keep the newest few per user so abandoned phones do not collect alerts forever.
    const mine = await this.prisma.parentPushToken.findMany({ where: { userId }, orderBy: { lastSeenAt: 'desc' }, select: { id: true } });
    if (mine.length > MAX_TOKENS_PER_USER) {
      await this.prisma.parentPushToken.deleteMany({ where: { id: { in: mine.slice(MAX_TOKENS_PER_USER).map((m) => m.id) } } });
    }
    return { registered: true };
  }

  async removeToken(userId: string, token: string) {
    const r = await this.prisma.parentPushToken.deleteMany({ where: { userId, token } });
    return { removed: r.count };
  }

  list(userId: string, unreadOnly: boolean) {
    return this.prisma.notification.findMany({
      where: { userId, ...(unreadOnly ? { readAt: null } : {}) },
      orderBy: { createdAt: 'desc' }, take: 100,
    });
  }

  async markRead(userId: string, id: string) {
    const r = await this.prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }

  async markAllRead(userId: string) {
    const r = await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return { updated: r.count };
  }
}
