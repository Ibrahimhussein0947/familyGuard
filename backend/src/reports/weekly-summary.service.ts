import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { isoDate, localDate } from '../common/time';
import { NotificationsService } from '../notifications/notifications.service';
import { PeriodReport, ReportsService } from './reports.service';

export const DAILY_SUMMARY_HOUR = 20; // family-local hour from which today's summary may be sent
export const SUMMARY_HOUR = 8; // family-local hour on Monday from which last week's summary may be sent

const fmt = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
};

/** Short, factual push text. Only numbers measured on the device; no judgement about the child. */
export function summaryText(r: PeriodReport): { title: string; body: string } {
  const before = r.kind === 'DAILY' ? 'the day before' : r.kind === 'MONTHLY' ? 'the month before' : 'the week before';
  const parts: string[] = [];
  if (r.changePct !== null) parts.push(`${r.changePct > 0 ? '+' : ''}${r.changePct}% vs ${before}`);
  const top = r.topApps[0];
  if (top) parts.push(`most used: ${top.label} (${fmt(top.ms)})`);
  if (r.deviceLimitDaysExceeded > 0) parts.push(r.kind === 'DAILY' ? 'over the daily limit' : `${r.deviceLimitDaysExceeded} ${r.deviceLimitDaysExceeded === 1 ? 'day' : 'days'} over the daily limit`);
  if (r.kind !== 'DAILY') parts.push(`${fmt(r.dailyAverageMs)} a day on average`);
  const noun = r.kind === 'DAILY' ? 'today' : r.kind === 'MONTHLY' ? 'month' : 'week';
  return { title: `${r.childName}'s ${noun}: ${fmt(r.totalMs)}`.slice(0, 120), body: (parts.join(' · ') + '.').slice(0, 400) };
}

/**
 * Weekly summary notification. Runs hourly; for every family whose local clock has passed Monday 08:00 it sends
 * last week's summary once per child. "Once" is enforced by looking for an existing notification, so a restart,
 * a missed hour or a second instance cannot double-send, and a backend that was down on Monday catches up later.
 */
@Injectable()
export class WeeklySummaryService {
  private readonly log = new Logger('WeeklySummary');
  constructor(
    private readonly prisma: PrismaService, private readonly access: AccessService,
    private readonly reports: ReportsService, private readonly notifications: NotificationsService,
  ) {}

  @Cron('5 * * * *')
  async hourly() {
    if (process.env.FG_DISABLE_JOBS === '1') return;
    await this.run().catch((e) => this.log.error(`weekly summary failed: ${(e as Error).message}`));
  }

  /** Local hour (0-23) in an IANA timezone. */
  static localHour(tz: string, now: Date): number {
    try { return Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now)); } catch { return now.getUTCHours(); }
  }

  async run(now = new Date()): Promise<{ sent: number; skipped: number }> {
    let sent = 0; let skipped = 0;
    const families = await this.prisma.familyAccount.findMany({ include: { owner: { select: { id: true, timezone: true, status: true } }, children: { select: { id: true } } } });
    for (const fam of families) {
      if (fam.owner.status !== 'ACTIVE' || !fam.children.length) continue;
      const today = localDate(fam.owner.timezone, now);
      const thisMonday = ReportsService.weekStart(isoDate(today));
      const afterMondayMorning = today > thisMonday || WeeklySummaryService.localHour(fam.owner.timezone, now) >= SUMMARY_HOUR;
      if (!afterMondayMorning) continue;
      const lastMonday = new Date(thisMonday.getTime() - 7 * 86_400_000);
      const weekStart = isoDate(lastMonday);
      const guardians = await this.access.guardianIds(fam.id);
      // only guardians who have not turned the summary off
      const optedIn = (await this.prisma.user.findMany({ where: { id: { in: guardians }, weeklySummary: true, status: 'ACTIVE' }, select: { id: true } })).map((u) => u.id);
      if (!optedIn.length) continue;

      for (const child of fam.children) {
        // per recipient, so a guardian who turns the summary back on mid-week still gets last week's once
        const have = await this.prisma.notification.findMany({
          where: { userId: { in: optedIn }, type: 'REPORT_READY', AND: [{ data: { path: ['childId'], equals: child.id } }, { data: { path: ['weekStart'], equals: weekStart } }] },
          select: { userId: true },
        });
        const recipients = optedIn.filter((id) => !have.some((h) => h.userId === id));
        if (!recipients.length) { skipped++; continue; }
        const report = await this.reports.weekly(fam.owner.id, child.id, weekStart);
        if (report.totalMs === 0) { skipped++; continue; } // nothing measured: a push would only be noise
        const { title, body } = summaryText(report);
        for (const userId of recipients) await this.notifications.create(userId, 'REPORT_READY', title, body, { kind: 'WEEKLY', childId: child.id, weekStart });
        sent++;
      }
    }
    if (sent) this.log.log(`weekly summaries sent: ${sent}`);
    return { sent, skipped };
  }
}
