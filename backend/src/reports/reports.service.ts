import { BadRequestException, Injectable } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { isoDate, localDate } from '../common/time';

const DAY = 86_400_000;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

export interface PeriodReport {
  kind: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  childName: string;
  from: string; to: string; // inclusive calendar dates
  totalMs: number;
  dailyAverageMs: number; // over the days of the period that have already started
  activeDays: number;
  days: { date: string; totalMs: number }[]; // zero-filled, one entry per calendar day
  busiestDay: { date: string; totalMs: number } | null;
  topApps: { packageName: string; label: string; category: string | null; ms: number; launches: number }[];
  byCategory: { category: string; ms: number }[];
  previous: { from: string; to: string; totalMs: number };
  changePct: number | null; // vs the previous period; null when there is nothing to compare with
  deviceLimitDaysExceeded: number;
}

/** Weekly and monthly reports. Everything is computed from application_usage rows, so totals reconcile with the raw data. */
@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService) {}

  /** Monday of the week containing `date` (weeks run Monday to Sunday). */
  static weekStart(date: string): Date {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new BadRequestException('date must be YYYY-MM-DD');
    const d = new Date(`${date}T00:00:00Z`);
    return addDays(d, -((d.getUTCDay() + 6) % 7));
  }

  static monthRange(month: string): { from: Date; to: Date } {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new BadRequestException('month must be YYYY-MM');
    const from = new Date(`${month}-01T00:00:00Z`);
    const to = addDays(new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + 1, 1)), -1);
    return { from, to };
  }

  /** One calendar day (YYYY-MM-DD), compared with the day before. Not stored: a day is cheap to rebuild. */
  async daily(userId: string, childId: string, date: string) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new BadRequestException('date must be YYYY-MM-DD');
    const day = new Date(`${date}T00:00:00Z`);
    return this.build(userId, childId, 'DAILY', day, day, addDays(day, -1), addDays(day, -1));
  }

  async weekly(userId: string, childId: string, date: string) {
    const from = ReportsService.weekStart(date);
    const report = await this.build(userId, childId, 'WEEKLY', from, addDays(from, 6), addDays(from, -7), addDays(from, -1));
    await this.prisma.weeklyReport.upsert({
      where: { childId_weekStart: { childId, weekStart: from } },
      create: { childId, weekStart: from, totalMs: BigInt(report.totalMs), data: report as object },
      update: { totalMs: BigInt(report.totalMs), data: report as object },
    });
    return report;
  }

  async monthly(userId: string, childId: string, month: string) {
    const { from, to } = ReportsService.monthRange(month);
    const prevTo = addDays(from, -1);
    const prevFrom = new Date(Date.UTC(prevTo.getUTCFullYear(), prevTo.getUTCMonth(), 1));
    const report = await this.build(userId, childId, 'MONTHLY', from, to, prevFrom, prevTo);
    await this.prisma.monthlyReport.upsert({
      where: { childId_monthStart: { childId, monthStart: from } },
      create: { childId, monthStart: from, totalMs: BigInt(report.totalMs), data: report as object },
      update: { totalMs: BigInt(report.totalMs), data: report as object },
    });
    return report;
  }

  private async build(userId: string, childId: string, kind: 'DAILY' | 'WEEKLY' | 'MONTHLY', from: Date, to: Date, pFrom: Date, pTo: Date): Promise<PeriodReport> {
    const child = await this.access.child(userId, childId);
    const tz = await this.access.familyTimezone(child.familyId);
    const today = localDate(tz);
    const where = { device: { childId }, usageDate: { gte: from, lte: to } };

    const [byDay, byApp, prev, limits, apps] = await Promise.all([
      this.prisma.applicationUsage.groupBy({ by: ['usageDate'], where, _sum: { foregroundMs: true } }),
      this.prisma.applicationUsage.groupBy({ by: ['packageName'], where, _sum: { foregroundMs: true, launchCount: true } }),
      this.prisma.applicationUsage.aggregate({ where: { device: { childId }, usageDate: { gte: pFrom, lte: pTo } }, _sum: { foregroundMs: true } }),
      this.prisma.screenTimeLimit.findMany({ where: { childId, enabled: true, scope: 'DEVICE' } }),
      this.prisma.installedApplication.findMany({ where: { device: { childId } }, include: { category: true } }),
    ]);

    const perDay = new Map(byDay.map((d) => [isoDate(d.usageDate), Number(d._sum.foregroundMs ?? 0n)]));
    const days: { date: string; totalMs: number }[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push({ date: isoDate(d), totalMs: perDay.get(isoDate(d)) ?? 0 });
    const totalMs = days.reduce((s, d) => s + d.totalMs, 0);
    const started = Math.max(1, days.filter((d) => d.date <= isoDate(today)).length);

    const meta = new Map(apps.map((a) => [a.packageName, a]));
    const perApp = byApp.map((a) => ({
      packageName: a.packageName, label: meta.get(a.packageName)?.label ?? a.packageName, category: meta.get(a.packageName)?.category?.key ?? null,
      ms: Number(a._sum.foregroundMs ?? 0n), launches: a._sum.launchCount ?? 0,
    })).sort((x, y) => y.ms - x.ms);
    const cats = new Map<string, number>();
    for (const a of perApp) cats.set(a.category ?? 'other', (cats.get(a.category ?? 'other') ?? 0) + a.ms);

    let exceeded = 0;
    const dev = limits[0];
    if (dev) {
      for (const d of days) {
        const weekend = [0, 6].includes(new Date(`${d.date}T00:00:00Z`).getUTCDay());
        if (d.totalMs / 60_000 > (weekend ? dev.weekendMinutes : dev.weekdayMinutes)) exceeded++;
      }
    }

    const prevMs = Number(prev._sum.foregroundMs ?? 0n);
    const busiest = days.reduce<{ date: string; totalMs: number } | null>((b, d) => (d.totalMs > (b?.totalMs ?? 0) ? d : b), null);
    return {
      kind, childName: child.displayName, from: isoDate(from), to: isoDate(to), totalMs,
      dailyAverageMs: Math.round(totalMs / started), activeDays: days.filter((d) => d.totalMs > 0).length, days, busiestDay: busiest,
      topApps: perApp.slice(0, 10), byCategory: [...cats].map(([category, ms]) => ({ category, ms })).sort((a, b) => b.ms - a.ms),
      previous: { from: isoDate(pFrom), to: isoDate(pTo), totalMs: prevMs },
      changePct: prevMs > 0 ? Math.round(((totalMs - prevMs) / prevMs) * 1000) / 10 : null,
      deviceLimitDaysExceeded: exceeded,
    };
  }
}
