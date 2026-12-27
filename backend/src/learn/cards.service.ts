import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { NEW_A_DAY, reviewed, SET_SIZE, sides } from './cards';
import { LearnService } from './learn.service';
import { shuffle, Subject } from './lessons';
import { Lang } from './tutor';

/** The pupil marks their own cards, so they earn no time and say nothing about a skill. */
@Injectable()
export class CardsService {
  constructor(private readonly prisma: PrismaService, private readonly learn: LearnService) {}

  /** Only what staff approved and a pupil may see. */
  private approved(grade: number) {
    return { grade, status: 'APPROVED', live: true, hasFigure: false, answerStatus: { not: 'UNVERIFIED' }, type: { in: ['MULTIPLE_CHOICE', 'TRUE_FALSE', 'SHORT_ANSWER'] } };
  }

  /** The cards due today, longest waiting first, then some new ones. */
  async today(childId: string, subject: Subject, language: Lang) {
    const { grade, day } = await this.learn.studying(childId);
    const [questions, seen, begun] = await Promise.all([
      this.prisma.learningQuestion.findMany({ where: { ...this.approved(grade), subject, language } }),
      this.prisma.learnCard.findMany({ where: { childId, question: { grade, subject, language } } }),
      this.prisma.learnCard.count({ where: { childId, first: day } }),
    ]);
    const mine = new Map(seen.map((c) => [c.questionId, c]));
    const cards = questions.flatMap((q) => {
      const side = sides(q);
      return side ? [{ id: q.id, topic: q.topic, ...side, why: q.explanation, due: mine.get(q.id)?.due.getTime() ?? null }] : [];
    });
    const due = cards.filter((c) => c.due !== null && c.due <= day.getTime()).sort((a, b) => a.due! - b.due!);
    const fresh = shuffle(cards.filter((c) => c.due === null), Math.random).slice(0, Math.max(0, NEW_A_DAY - begun));
    const later = cards.filter((c) => c.due !== null && c.due > day.getTime()).map((c) => c.due!);
    return {
      cards: [...due, ...fresh].slice(0, SET_SIZE).map(({ due: _, ...card }) => card),
      total: cards.length,
      next: later.length ? new Date(Math.min(...later)).toISOString().slice(0, 10) : null,
    };
  }

  async review(childId: string, questionId: string, knew: boolean) {
    const { grade, day } = await this.learn.studying(childId);
    if (!(await this.prisma.learningQuestion.count({ where: { ...this.approved(grade), id: questionId } }))) throw new NotFoundException('That card is no longer available.');
    const key = { childId_questionId: { childId, questionId } };
    const card = await this.prisma.learnCard.findUnique({ where: key });
    // answered again before it is due, it stays where it is: tapping twice cannot push it a month away
    if (card && card.due > day) return { due: card.due.toISOString().slice(0, 10) };
    const next = reviewed(card?.box ?? null, knew, day.getTime());
    await this.prisma.learnCard.upsert({ where: key, create: { childId, questionId, first: day, ...next }, update: next });
    return { due: next.due.toISOString().slice(0, 10) };
  }
}
