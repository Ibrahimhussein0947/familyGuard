import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { isoDate, localDate } from '../common/time';
import { QUIZ_MINUTES } from '../extras/quiz';
import { NotificationsService } from '../notifications/notifications.service';
import { CORE_SUBJECTS, PRACTICE_QUESTIONS, Subject, SUBJECT_NAMES, SUBJECTS } from './lessons';
import { improved, percent, Result, topicLevels } from './mastery';
import { skillProgress } from './skill-progress';
import { understanding } from './diagnosis';

const DAY = 86_400_000;
const WEEKLY_HOUR = 9; // family-local hour on Monday from which last week's learning report may be announced

/** A set left open longer than this was put aside, not worked on. */
const IDLE_SECONDS = 30 * 60;

/** The middle time a child took for one question, from getting a set to answering it; null with nothing to judge. */
export function secondsPerQuestion(sets: { kind: string; correct: number | null; createdAt: Date; usedAt: Date | null }[]): number | null {
  const times = sets.filter((r) => r.kind === 'PRACTICE' && r.correct !== null && r.usedAt)
    .map((r) => (r.usedAt!.getTime() - r.createdAt.getTime()) / 1000).filter((s) => s > 0 && s <= IDLE_SECONDS).sort((a, b) => a - b);
  if (!times.length) return null;
  const mid = times.length >> 1;
  return Math.round((times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2) / PRACTICE_QUESTIONS);
}

/** The Monday of a family-local date. */
export const monday = (day: Date) => new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY);

/** What parents see: results and totals. The words a child types to the tutor are never stored, so never shown. */
@Injectable()
export class AcademicService {
  private readonly log = new Logger('Academic');
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService, private readonly notifications: NotificationsService) {}

  private async today(familyId: string, now = new Date()) { return localDate(await this.access.familyTimezone(familyId), now); }

  private sets(childId: string, from: Date) {
    return this.prisma.learnSet.findMany({ where: { childId, day: { gte: from }, kind: { not: 'WISH' } }, select: { kind: true, subject: true, topic: true, correct: true, rewarded: true, day: true, createdAt: true, usedAt: true } });
  }

  private results(rows: Awaited<ReturnType<AcademicService['sets']>>): Result[] {
    return rows.filter((r) => r.kind === 'PRACTICE' && r.correct !== null).map((r) => ({ subject: r.subject, topic: r.topic, correct: r.correct!, of: PRACTICE_QUESTIONS, at: r.createdAt.getTime() }));
  }

  /** Marked exam questions, grouped by topic, in the same shape as practice results. */
  private async examResults(childId: string, from: Date, to?: Date): Promise<Result[]> {
    const exams = await this.prisma.learnExam.findMany({ where: { childId, day: { gte: from, ...(to ? { lte: to } : {}) }, submittedAt: { not: null } }, select: { subject: true, results: true, submittedAt: true } });
    return exams.flatMap((e) => {
      const marked = (e.results ?? []) as { topic: string; correct: boolean }[];
      return [...new Set(marked.map((m) => m.topic))].map((topic) => {
        const mine = marked.filter((m) => m.topic === topic);
        return { subject: e.subject, topic, correct: mine.filter((m) => m.correct).length, of: mine.length, at: e.submittedAt!.getTime() };
      });
    });
  }

  /** Practice and exams together: everything a skill level is judged on. */
  async history(childId: string, from: Date, to?: Date): Promise<Result[]> {
    const rows = await this.sets(childId, from);
    return [...this.results(to ? rows.filter((r) => r.day <= to) : rows), ...(await this.examResults(childId, from, to))];
  }

  /** Each goal with the practice sets finished since Monday. */
  async goals(childId: string, day: Date) {
    const [goals, done] = await Promise.all([
      this.prisma.learnGoal.findMany({ where: { childId }, orderBy: { subject: 'asc' } }),
      this.prisma.learnSet.groupBy({ by: ['subject'], where: { childId, kind: 'PRACTICE', correct: { not: null }, day: { gte: monday(day) } }, _count: true }),
    ]);
    return goals.map((g) => ({
      subject: g.subject, name: SUBJECT_NAMES[g.subject as Subject], target: g.setsPerWeek,
      done: done.find((d) => d.subject === g.subject)?._count ?? 0, agreed: !!g.agreedAt,
    }));
  }

  async levels(childId: string, day: Date) { return topicLevels(await this.history(childId, new Date(day.getTime() - 89 * DAY))); }

  private async screenMinutes(childId: string, from: Date, to: Date) {
    const rows = await this.prisma.applicationUsage.groupBy({ by: ['usageDate'], where: { device: { childId }, usageDate: { gte: from, lte: to } }, _sum: { foregroundMs: true } });
    return rows.length ? Math.round(rows.reduce((n, r) => n + Number(r._sum.foregroundMs ?? 0n), 0) / rows.length / 60_000) : null;
  }

  async dashboard(userId: string, childId: string, period: 'week' | 'month') {
    const child = await this.access.child(userId, childId);
    const day = await this.today(child.familyId);
    const days = period === 'week' ? 7 : 30;
    const from = new Date(day.getTime() - (days - 1) * DAY);
    const before = new Date(from.getTime() - days * DAY);
    const rows = await this.sets(childId, new Date(day.getTime() - 89 * DAY));
    const inside = (a: Date, b: Date) => rows.filter((r) => r.day >= a && r.day <= b);
    const current = inside(from, day);
    const now = this.results(current);
    const past = this.results(inside(before, new Date(from.getTime() - DAY)));
    const last = new Date(from.getTime() - DAY);
    const [all, mineNow, minePast] = await Promise.all([this.history(childId, new Date(day.getTime() - 89 * DAY)), this.history(childId, from, day), this.history(childId, before, last)]);
    const topics = topicLevels(all);
    const [exams, plan, badges] = await Promise.all([
      this.prisma.learnExam.findMany({ where: { childId, submittedAt: { not: null }, day: { gte: from } }, orderBy: { submittedAt: 'desc' }, take: 10, select: { subject: true, topic: true, score: true, outOf: true, late: true, day: true, mode: true, resourceId: true } }),
      this.prisma.studyPlan.findUnique({ where: { childId } }),
      this.prisma.learnBadge.findMany({ where: { childId }, orderBy: { earnedAt: 'desc' }, select: { code: true } }),
    ]);
    const papers = await this.prisma.eduResource.findMany({ where: { id: { in: exams.map((e) => e.resourceId).filter((x): x is string => !!x) } }, select: { id: true, title: true } });
    return {
      period, grade: child.grade, enabled: child.learnEnabled,
      overview: {
        sets: now.length, percent: percent(now), percentBefore: percent(past), daysStudied: new Set(current.map((r) => r.day.getTime())).size,
        questionsAsked: current.filter((r) => r.kind === 'ASK').length, minutesEarned: current.filter((r) => r.rewarded).length * QUIZ_MINUTES,
      },
      // a separate science is listed once the child has practised it
      subjects: SUBJECTS.filter((s) => (CORE_SUBJECTS as readonly string[]).includes(s) || mineNow.some((r) => r.subject === s)).map((subject) => {
        const mine = mineNow.filter((r) => r.subject === subject);
        return { subject, sets: mine.length, percent: percent(mine), topics: topics.filter((t) => t.subject === subject).map(({ topic, sets, percent: pct, level }) => ({ topic, sets, percent: pct, level })) };
      }),
      improved: improved(mineNow, minePast),
      exams: exams.map(({ resourceId, ...e }) => ({ ...e, paper: papers.find((p) => p.id === resourceId)?.title ?? null, day: isoDate(e.day) })),
      upcomingExams: ((plan?.exams ?? []) as { subject: string; date: string }[]).filter((e) => e.date >= isoDate(day)),
      badges: badges.map((b) => b.code),
      skillLessons: await this.prisma.learnStep.count({ where: { childId } }),
      libraryStudied: await this.prisma.learnViewed.count({ where: { childId, viewedAt: { gte: from } } }),
      strong: topics.filter((t) => t.level === 'STRONG').map(({ subject, topic }) => ({ subject, topic })),
      revise: topics.filter((t) => t.level === 'NEEDS_PRACTICE').map(({ subject, topic }) => ({ subject, topic })),
      goals: await this.goals(childId, day),
      cheer: child.learnCheer,
      activity: {
        started: current.filter((r) => r.kind === 'PRACTICE').length,
        finished: now.length,
        secondsPerQuestion: secondsPerQuestion(current),
        secondsBefore: secondsPerQuestion(inside(before, last)),
        days: Array.from({ length: days }, (_, i) => new Date(from.getTime() + i * DAY)).map((d) => {
          const done = this.results(inside(d, d));
          return { date: isoDate(d), sets: done.length, percent: percent(done) };
        }),
      },
      rewards: (await this.prisma.learnReward.findMany({ where: { childId }, orderBy: { createdAt: 'desc' }, take: 5 }))
        .map((r) => ({ minutes: r.minutes, note: r.note, at: r.createdAt.toISOString() })),
      mistakes: await this.repeatedMistakes(childId),
      understanding: await this.understanding(childId),
      screenMinutesPerDay: await this.screenMinutes(childId, from, day),
    };
  }

  /** Only mistakes that repeat, in the words a reviewer approved. Every language is sent; the app picks one. */
  private async repeatedMistakes(childId: string) {
    const ids = [...(await skillProgress(this.prisma, childId)).values()].flatMap((p) => p.mistakeId ?? []);
    const rows = ids.length ? await this.prisma.mistake.findMany({ where: { id: { in: ids } }, include: { skill: true }, orderBy: [{ skill: { subject: 'asc' } }, { skill: { position: 'asc' } }] }) : [];
    return rows.map((m) => ({ subject: m.skill.subject, skill: m.skill.name, description: m.description, advice: m.parentAdvice }));
  }

  /** Where each skill stands, from answers over time and not from one mark. */
  private async understanding(childId: string) {
    const progress = await skillProgress(this.prisma, childId);
    const skills = progress.size ? await this.prisma.skill.findMany({ where: { id: { in: [...progress.keys()] } }, orderBy: [{ subject: 'asc' }, { position: 'asc' }] }) : [];
    return skills.flatMap((s) => {
      const level = understanding(progress.get(s.id)!.state);
      return level ? [{ subject: s.subject, skill: s.name, level }] : [];
    });
  }

  async setGoal(userId: string, childId: string, subject: string, setsPerWeek: number) {
    await this.access.child(userId, childId);
    const key = { childId_subject: { childId, subject } };
    if (!setsPerWeek) await this.prisma.learnGoal.deleteMany({ where: { childId, subject } });
    // a changed goal is a new one for the child to agree to
    else await this.prisma.learnGoal.upsert({ where: key, create: { childId, subject, setsPerWeek }, update: { setsPerWeek, agreedAt: null } });
    return { subject, setsPerWeek };
  }

  async cheer(userId: string, childId: string, message: string) {
    await this.access.child(userId, childId);
    await this.prisma.childProfile.update({ where: { id: childId }, data: { learnCheer: message.trim() || null } });
    return { sent: true };
  }

  /** Extra minutes count today; the words appear on the child's Learn screen. */
  async reward(userId: string, childId: string, minutes: number, note = '') {
    const child = await this.access.child(userId, childId);
    const words = note.trim();
    if (!minutes && !words) throw new BadRequestException('Choose extra minutes or write what the reward is.');
    const message = ['A reward from your parent!', minutes ? `${minutes} extra minutes today.` : '', words].filter(Boolean).join(' ').slice(0, 120);
    await this.prisma.$transaction([
      this.prisma.learnReward.create({ data: { childId, minutes, note: words, givenBy: userId } }),
      this.prisma.childProfile.update({ where: { id: childId }, data: { learnCheer: message } }),
      ...(minutes ? [this.prisma.timeGrant.create({ data: { childId, minutes, validDate: await this.today(child.familyId), grantedBy: userId } })] : []),
    ]);
    return { minutes, note: words };
  }

  async agree(childId: string, subject: string) {
    await this.prisma.learnGoal.updateMany({ where: { childId, subject, agreedAt: null }, data: { agreedAt: new Date() } });
  }

  /** Called after a set is answered: tells the parents once, when this set is the one that reaches the week's goal. */
  async goalReached(childId: string, subject: string, day: Date) {
    const goal = (await this.goals(childId, day)).find((g) => g.subject === subject);
    if (!goal || goal.done !== goal.target) return;
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    await this.notifications.notifyGuardians(child.familyId, 'REPORT_READY', `${child.displayName} reached a study goal`.slice(0, 120),
      `${goal.target} ${goal.name} practice set(s) done this week.`, { kind: 'LEARNING_GOAL', childId });
  }

  @Cron('20 * * * *')
  async hourly() {
    if (process.env.FG_DISABLE_JOBS === '1') return;
    await this.weekly().catch((e) => this.log.error(`learning report notice failed: ${(e as Error).message}`));
  }

  /** On Monday, one notice per child who practised last week, to guardians who keep the weekly summary on. */
  async weekly(now = new Date()) {
    let sent = 0;
    const children = await this.prisma.childProfile.findMany({
      where: { learnSets: { some: { createdAt: { gte: new Date(now.getTime() - 15 * DAY) } } } },
      select: { id: true, displayName: true, familyId: true },
    });
    for (const child of children) {
      const tz = await this.access.familyTimezone(child.familyId);
      const today = localDate(tz, now);
      const thisMonday = monday(today);
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(now));
      if (today <= thisMonday && hour < WEEKLY_HOUR) continue;
      const lastMonday = new Date(thisMonday.getTime() - 7 * DAY);
      const done = this.results((await this.sets(child.id, lastMonday)).filter((r) => r.day < thisMonday));
      if (!done.length) continue;
      const guardians = await this.access.guardianIds(child.familyId);
      const users = await this.prisma.user.findMany({ where: { id: { in: guardians }, weeklySummary: true, status: 'ACTIVE' }, select: { id: true } });
      const week = isoDate(lastMonday);
      for (const u of users) {
        const have = await this.prisma.notification.findFirst({
          where: { userId: u.id, type: 'REPORT_READY', AND: [{ data: { path: ['childId'], equals: child.id } }, { data: { path: ['learnWeek'], equals: week } }] },
        });
        if (have) continue;
        await this.notifications.create(u.id, 'REPORT_READY', `${child.displayName}'s learning report is ready`.slice(0, 120),
          `${done.length} practice set(s) last week, ${percent(done)}% right.`, { kind: 'LEARNING', childId: child.id, learnWeek: week });
        sent++;
      }
    }
    return { sent };
  }
}
