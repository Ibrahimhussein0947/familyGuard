import { Injectable, Logger } from '@nestjs/common';
import { NotificationType, Prisma } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { PushService } from '../common/push.service';
import { inQuietHours, localMinuteOfDay } from '../common/time';

const MAX_TOKENS_PER_USER = 10;

/** Alerts that still ring during a guardian's quiet hours: a child asking for help or protection being switched off. */
export const URGENT_KINDS = new Set(['SOS', 'PROTECTION_LOST', 'PROTECTION_STILL_OFF', 'REMOVAL_ATTEMPT', 'GUARD_OFF', 'RELEASE_PENDING', 'RELEASE_DONE', 'REMOVAL_PIN_FAILED', 'REMOVED_WITH_PIN']);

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

  /** One message to many people at once. */
  async notifyMany(userIds: string[], type: NotificationType, title: string, body: string, data?: Prisma.InputJsonValue) {
    await this.prisma.notification.createMany({ data: userIds.map((userId) => ({ userId, type, title, body, data })) });
    this.pushTo(userIds, type, title, body, data);
  }

  /**
   * Best-effort phone alert. The stored notification is the record; push only tells the parent to look.
   * Never awaited by callers and never throws: a push problem must not fail a command acknowledgement.
   */
  private pushTo(userIds: string[], type: NotificationType, title: string, body: string, data?: Prisma.InputJsonValue) {
    void (async () => {
      const kind = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>).kind : undefined;
      let recipients = userIds;
      // A child's SOS always rings every guardian, suspended ones too: a child asking for help must still reach a parent.
      if (kind !== 'SOS') {
        const people = await this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, status: true, timezone: true, quietFromMinute: true, quietToMinute: true } });
        // Quiet hours hold back the phone alert only: the notification is still stored and listed in the app.
        const urgent = typeof kind === 'string' && URGENT_KINDS.has(kind);
        const now = new Date();
        recipients = people
          .filter((u) => u.status !== 'SUSPENDED' && (urgent || !inQuietHours(u.quietFromMinute, u.quietToMinute, localMinuteOfDay(u.timezone, now))))
          .map((u) => u.id);
        if (!recipients.length) return;
      }
      const tokens = await this.prisma.parentPushToken.findMany({ where: { userId: { in: recipients } } });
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
