import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { isoDate, localDate } from '../common/time';
import { NotificationsService } from '../notifications/notifications.service';
import { ReportsService } from './reports.service';
import { DAILY_SUMMARY_HOUR, SUMMARY_HOUR, summaryText, WeeklySummaryService } from './weekly-summary.service';

/**
 * Daily and monthly summary notifications, the same idea as the weekly one:
 *  - daily: from 20:00 family time, today's summary, only for guardians who turned it on (off by default);
 *  - monthly: from 08:00 on the 1st, last month's summary, for guardians who have not turned it off.
 * "Once" is enforced by looking for an existing notification per recipient, child and period, so a restart, a
 * missed hour or a second instance cannot double-send, and a monthly summary missed on the 1st is still sent later.
 * A period with no measured usage sends nothing.
 */
@Injectable()
export class PeriodSummaryService {
  private readonly log = new Logger('PeriodSummary');
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService,
    private readonly reports: ReportsService, private readonly notifications: NotificationsService,
  ) {}

  @Cron('10 * * * *')
  async hourly() {
    if (process.env.FG_DISABLE_JOBS === '1') return;
    await this.run().catch((e) => this.log.error(`period summary failed: ${(e as Error).message}`));
  }

  async run(now = new Date()): Promise<{ daily: number; monthly: number }> {
    let daily = 0; let monthly = 0;
    const families = await this.prisma.familyAccount.findMany({ include: { owner: { select: { id: true, timezone: true, status: true } }, children: { select: { id: true } } } });
    for (const fam of families) {
      if (fam.owner.status !== 'ACTIVE' || !fam.children.length) continue;
      const tz = fam.owner.timezone;
      const today = localDate(tz, now);
      const hour = WeeklySummaryService.localHour(tz, now);
      const guardians = await this.access.guardianIds(fam.id);

      if (hour >= DAILY_SUMMARY_HOUR) {
        const date = isoDate(today);
        const optedIn = await this.optedIn(guardians, 'dailySummary');
        for (const child of fam.children) {
          const recipients = await this.unsent(optedIn, child.id, 'DAILY', 'date', date);
          if (!recipients.length) continue;
          const report = await this.reports.daily(fam.owner.id, child.id, date);
          if (report.totalMs === 0) continue;
          const { title, body } = summaryText(report);
          for (const userId of recipients) await this.notifications.create(userId, 'REPORT_READY', title, body, { kind: 'DAILY', childId: child.id, date });
          daily++;
        }
      }

      if (today.getUTCDate() > 1 || hour >= SUMMARY_HOUR) {
        const prev = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1));
        const month = `${prev.getUTCFullYear()}-${String(prev.getUTCMonth() + 1).padStart(2, '0')}`;
        const optedIn = await this.optedIn(guardians, 'monthlySummary');
        for (const child of fam.children) {
          const recipients = await this.unsent(optedIn, child.id, 'MONTHLY', 'month', month);
          if (!recipients.length) continue;
          const report = await this.reports.monthly(fam.owner.id, child.id, month);
          if (report.totalMs === 0) continue;
          const { title, body } = summaryText(report);
          for (const userId of recipients) await this.notifications.create(userId, 'REPORT_READY', title, body, { kind: 'MONTHLY', childId: child.id, month });
          monthly++;
        }
      }
    }
    if (daily || monthly) this.log.log(`summaries sent: daily ${daily}, monthly ${monthly}`);
    return { daily, monthly };
  }

  private async optedIn(guardians: string[], field: 'dailySummary' | 'monthlySummary'): Promise<string[]> {
    if (!guardians.length) return [];
    return (await this.prisma.user.findMany({ where: { id: { in: guardians }, [field]: true, status: 'ACTIVE' }, select: { id: true } })).map((u) => u.id);
  }

  /** Recipients who have not yet been sent this child's summary for this period. */
  private async unsent(userIds: string[], childId: string, kind: 'DAILY' | 'MONTHLY', key: 'date' | 'month', value: string): Promise<string[]> {
    if (!userIds.length) return [];
    const have = await this.prisma.notification.findMany({
      where: { userId: { in: userIds }, type: 'REPORT_READY', AND: [{ data: { path: ['childId'], equals: childId } }, { data: { path: ['kind'], equals: kind } }, { data: { path: [key], equals: value } }] },
      select: { userId: true },
    });
    return userIds.filter((id) => !have.some((h) => h.userId === id));
  }
}
