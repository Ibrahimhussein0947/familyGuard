import { Injectable, NotFoundException } from '@nestjs/common';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { isoDate, localDate } from '../common/time';
import { evaluate, InsightInput } from './rules';

const DAY = 86_400_000;
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

@Injectable()
export class InsightsService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService) {}

  /** Read the numbers the rules need: the 7 complete days before today (family time) and the 7 before those. */
  async input(childId: string, name: string, familyId: string, now = new Date()): Promise<InsightInput> {
    const tz = await this.access.familyTimezone(familyId);
    const end = addDays(localDate(tz, now), -1); // yesterday: today is still incomplete
    const start = addDays(end, -6);
    const prevStart = addDays(start, -7);
    const prevEnd = addDays(start, -1);

    const [byDay, prevAgg, byApp, prevByApp, limit, bedtime, apps] = await Promise.all([
      this.prisma.applicationUsage.groupBy({ by: ['usageDate'], where: { device: { childId }, usageDate: { gte: start, lte: end } }, _sum: { foregroundMs: true } }),
      this.prisma.applicationUsage.aggregate({ where: { device: { childId }, usageDate: { gte: prevStart, lte: prevEnd } }, _sum: { foregroundMs: true } }),
      this.prisma.applicationUsage.groupBy({ by: ['packageName'], where: { device: { childId }, usageDate: { gte: start, lte: end } }, _sum: { foregroundMs: true } }),
      this.prisma.applicationUsage.groupBy({ by: ['packageName'], where: { device: { childId }, usageDate: { gte: prevStart, lte: prevEnd } }, _sum: { foregroundMs: true } }),
      this.prisma.screenTimeLimit.findFirst({ where: { childId, enabled: true, scope: 'DEVICE' } }),
      this.prisma.schedule.count({ where: { childId, enabled: true, type: 'BEDTIME' } }),
      this.prisma.installedApplication.findMany({ where: { device: { childId } }, include: { category: true } }),
    ]);
    const perDay = new Map(byDay.map((d) => [isoDate(d.usageDate), Number(d._sum.foregroundMs ?? 0n)]));
    const days = Array.from({ length: 7 }, (_, k) => { const date = isoDate(addDays(start, k)); return { date, totalMs: perDay.get(date) ?? 0 }; });
    const cat = new Map(apps.map((a) => [a.packageName, a.category?.key ?? 'other']));
    const byCat = (rows: { packageName: string; _sum: { foregroundMs: bigint | null } }[]) => {
      const m: Record<string, number> = {};
      for (const r of rows) { const k = cat.get(r.packageName) ?? 'other'; m[k] = (m[k] ?? 0) + Number(r._sum.foregroundMs ?? 0n); }
      return m;
    };
    return {
      childName: name, from: isoDate(start), to: isoDate(end), days, previousTotalMs: Number(prevAgg._sum.foregroundMs ?? 0n),
      categories: byCat(byApp), previousCategories: byCat(prevByApp),
      deviceLimit: limit ? { weekdayMinutes: limit.weekdayMinutes, weekendMinutes: limit.weekendMinutes } : undefined,
      hasBedtimeSchedule: bedtime > 0,
    };
  }

  /**
   * Computes the insights for the latest complete 7 days and stores new ones. An insight is stored once per kind and
   * window, so reloading the screen does not repeat it and a dismissed one stays dismissed for that window.
   */
  async list(userId: string, childId: string, now = new Date()) {
    const child = await this.access.child(userId, childId);
    const input = await this.input(child.id, child.displayName, child.familyId, now);
    for (const ins of evaluate(input)) {
      const exists = await this.prisma.aiRecommendation.findFirst({
        where: { childId, kind: ins.kind, AND: [{ evidence: { path: ['to'], equals: input.to } }] }, select: { id: true },
      });
      if (!exists) await this.prisma.aiRecommendation.create({ data: { childId, kind: ins.kind, severity: ins.severity, message: ins.message, evidence: ins.evidence as object } });
    }
    const rows = await this.prisma.aiRecommendation.findMany({
      where: { childId, dismissedAt: null, createdAt: { gte: new Date(now.getTime() - 14 * DAY) } }, orderBy: { createdAt: 'desc' }, take: 20,
    });
    const rank = { WARNING: 0, NOTICE: 1, INFO: 2 } as const;
    return {
      window: { from: input.from, to: input.to },
      enoughData: input.days.filter((d) => d.totalMs > 0).length >= 3,
      insights: rows.sort((a, b) => rank[a.severity] - rank[b.severity]).map((r) => ({ id: r.id, kind: r.kind, severity: r.severity, message: r.message, evidence: r.evidence, createdAt: r.createdAt })),
    };
  }

  async dismiss(userId: string, id: string) {
    const rec = await this.prisma.aiRecommendation.findUnique({ where: { id } });
    if (!rec) throw new NotFoundException('Not found');
    await this.access.child(userId, rec.childId); // 404 for anyone outside the family
    await this.prisma.aiRecommendation.update({ where: { id }, data: { dismissedAt: new Date() } });
    return { dismissed: true };
  }
}
