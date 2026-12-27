import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AcademicService } from './academic.service';
import { LearnService } from './learn.service';
import { topicLevels } from './mastery';
import { skillProgress } from './skill-progress';
import { roadmap, teachingOrder } from './target';
import { TargetDto } from './wish.dto';

const DAY = 86_400_000;

/** The child's goal with a date, one at a time. They are told on screen that their parent can see it. */
@Injectable()
export class TargetService {
  constructor(private readonly prisma: PrismaService, private readonly learn: LearnService, private readonly academic: AcademicService) {}

  /** The goal with its weeks, or null when there is none. Also what parents see. */
  async progress(childId: string, day: Date) {
    const target = await this.prisma.learnTarget.findUnique({ where: { childId } });
    if (!target) return null;
    const { grade, subject, topic } = target;
    // only approved skills that have questions to answer: without them a skill could never count as learned
    const skills = await this.prisma.skill.findMany({
      where: { grade, subject, topic, status: 'APPROVED', questions: { some: { status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' }, type: { in: ['MULTIPLE_CHOICE', 'TRUE_FALSE'] } } } },
      select: { id: true, name: true, position: true, needs: { select: { needsId: true } } },
    });
    const known = skills.length ? await skillProgress(this.prisma, childId, subject) : new Map<string, { state: string }>();
    const items = teachingOrder(skills.map((s) => ({ ...s, needs: s.needs.map((n) => n.needsId) })))
      .map((s) => ({ name: (s.name as { en: string }).en, done: ['TO_CHECK', 'SECURE'].includes(known.get(s.id)?.state ?? '') }));
    if (!items.length) {
      const levels = topicLevels(await this.academic.history(childId, new Date(day.getTime() - 89 * DAY)));
      items.push({ name: topic, done: levels.some((l) => l.subject === subject && l.topic === topic && l.level === 'STRONG') });
    }
    return { subject, topic, by: target.by.toISOString().slice(0, 10), bySkill: !!skills.length, ...roadmap(items, target.since.getTime(), target.by.getTime(), day.getTime(), !skills.length) };
  }

  async get(childId: string) {
    const { day } = await this.learn.studying(childId);
    return { target: await this.progress(childId, day) };
  }

  async set(childId: string, dto: TargetDto) {
    const { grade, day } = await this.learn.studying(childId);
    if (!(await this.learn.catalogue()).get(grade)?.[dto.subject].includes(dto.topic)) throw new BadRequestException('That topic is not in your class.');
    const by = new Date(`${dto.by}T00:00:00Z`);
    const away = (by.getTime() - day.getTime()) / DAY;
    if (!(away >= 7 && away <= 366)) throw new BadRequestException('Choose a date between one week and one year from today.');
    const data = { grade, subject: dto.subject, topic: dto.topic, by, since: day };
    await this.prisma.learnTarget.upsert({ where: { childId }, create: { childId, ...data }, update: data });
    return { target: await this.progress(childId, day) };
  }

  async remove(childId: string) {
    await this.learn.studying(childId);
    await this.prisma.learnTarget.deleteMany({ where: { childId } });
    return { target: null };
  }
}
