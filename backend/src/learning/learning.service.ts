import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { AnswerDto } from './learning.dto';
import { bktUpdate, DEFAULT_BKT, isMastered } from './mastery';
import { ConceptInfo, MasteryInfo, recommendNext } from './recommend';

/**
 * Learning is keyed to a ChildProfile and reached through the guardian's account, the same way every other child
 * resource is (AccessService.child): the child has no login of their own, and a guardian sits with them or hands
 * them the app. Unknown and forbidden children both 404.
 */
@Injectable()
export class LearningService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService) {}

  subjects() {
    return this.prisma.learnSubject.findMany({ orderBy: [{ level: 'asc' }, { name: 'asc' }], select: { id: true, code: true, name: true, level: true } });
  }

  private async loadConcepts(subjectId: string): Promise<ConceptInfo[]> {
    const subject = await this.prisma.learnSubject.findUnique({
      where: { id: subjectId },
      include: { topics: { orderBy: { position: 'asc' }, include: { concepts: { orderBy: { position: 'asc' }, include: { requires: true } } } } },
    });
    if (!subject) throw new NotFoundException('Not found');
    let order = 0;
    return subject.topics.flatMap((t) => t.concepts.map((c) => ({
      id: c.id, name: c.name, topic: t.name, order: order++, requires: c.requires.map((r) => r.requiresId),
    })));
  }

  async subject(subjectId: string) {
    const s = await this.prisma.learnSubject.findUnique({
      where: { id: subjectId },
      include: { topics: { orderBy: { position: 'asc' }, include: { concepts: { orderBy: { position: 'asc' }, include: { requires: true } } } } },
    });
    if (!s) throw new NotFoundException('Not found');
    return {
      id: s.id, code: s.code, name: s.name, level: s.level,
      topics: s.topics.map((t) => ({
        id: t.id, name: t.name,
        concepts: t.concepts.map((c) => ({ id: c.id, name: c.name, requires: c.requires.map((r) => r.requiresId) })),
      })),
    };
  }

  private async masteryMap(childId: string, conceptIds: string[]): Promise<Map<string, MasteryInfo>> {
    const rows = await this.prisma.learnMastery.findMany({ where: { childId, conceptId: { in: conceptIds } } });
    return new Map(rows.map((r) => [r.conceptId, { p: r.pMastery, evidence: r.evidence }]));
  }

  async mastery(userId: string, childId: string, subjectId: string) {
    await this.access.child(userId, childId);
    const concepts = await this.loadConcepts(subjectId);
    const m = await this.masteryMap(childId, concepts.map((c) => c.id));
    const items = concepts.map((c) => {
      const x = m.get(c.id) ?? { p: DEFAULT_BKT.prior, evidence: 0 };
      return { conceptId: c.id, name: c.name, topic: c.topic, p: round(x.p), evidence: x.evidence, mastered: isMastered(x.p, x.evidence) };
    });
    return { subjectId, concepts: items, masteredCount: items.filter((i) => i.mastered).length, total: items.length };
  }

  /** Next recommended concept with the reason, plus one question to answer for it (never revealing the answer). */
  async next(userId: string, childId: string, subjectId: string) {
    await this.access.child(userId, childId);
    const concepts = await this.loadConcepts(subjectId);
    const m = await this.masteryMap(childId, concepts.map((c) => c.id));
    const rec = recommendNext(concepts, m);
    if (!rec.conceptId) return { ...rec, question: null };
    const question = await this.pickQuestion(childId, rec.conceptId, m.get(rec.conceptId)?.p ?? DEFAULT_BKT.prior);
    return { ...rec, question };
  }

  /** A question for one concept: difficulty matched to the estimate, never-answered first, then the one answered longest ago. */
  async question(userId: string, childId: string, conceptId: string) {
    await this.access.child(userId, childId);
    const concept = await this.prisma.learnConcept.findUnique({ where: { id: conceptId } });
    if (!concept) throw new NotFoundException('Not found');
    const m = await this.masteryMap(childId, [conceptId]);
    return this.pickQuestion(childId, conceptId, m.get(conceptId)?.p ?? DEFAULT_BKT.prior);
  }

  private async pickQuestion(childId: string, conceptId: string, p: number) {
    const questions = await this.prisma.learnQuestion.findMany({ where: { conceptId } });
    if (!questions.length) return null;
    const last = await this.prisma.learnResponse.groupBy({
      by: ['questionId'], where: { childId, questionId: { in: questions.map((q) => q.id) } }, _max: { createdAt: true },
    });
    const seen = new Map(last.map((l) => [l.questionId, l._max.createdAt?.getTime() ?? 0]));
    const target = p < 0.4 ? 1 : p < 0.7 ? 2 : 3;
    const q = [...questions].sort((a, b) =>
      (seen.has(a.id) ? 1 : 0) - (seen.has(b.id) ? 1 : 0) ||
      (seen.get(a.id) ?? 0) - (seen.get(b.id) ?? 0) ||
      Math.abs(a.difficulty - target) - Math.abs(b.difficulty - target) ||
      a.id.localeCompare(b.id),
    )[0];
    return { id: q.id, conceptId: q.conceptId, stem: q.stem, options: q.options as string[], difficulty: q.difficulty };
  }

  async answer(userId: string, childId: string, dto: AnswerDto) {
    await this.access.child(userId, childId);
    const q = await this.prisma.learnQuestion.findUnique({ where: { id: dto.questionId } });
    if (!q) throw new NotFoundException('Not found');
    const options = q.options as string[];
    if (dto.chosenIndex >= options.length) throw new BadRequestException('chosenIndex is not one of the options');

    const existing = await this.prisma.learnResponse.findUnique({ where: { childId_clientId: { childId, clientId: dto.clientId } } });
    if (existing) return this.result(existing.isCorrect, q, await this.currentMastery(childId, q.conceptId));

    const isCorrect = dto.chosenIndex === q.correctIndex;
    try {
      const mastery = await this.prisma.$transaction(async (tx) => {
        await tx.learnResponse.create({ data: { childId, questionId: q.id, chosenIndex: dto.chosenIndex, isCorrect, timeMs: dto.timeMs, clientId: dto.clientId } });
        const cur = await tx.learnMastery.findUnique({ where: { childId_conceptId: { childId, conceptId: q.conceptId } } });
        const p = bktUpdate(cur?.pMastery ?? DEFAULT_BKT.prior, isCorrect);
        const evidence = (cur?.evidence ?? 0) + 1;
        await tx.learnMastery.upsert({
          where: { childId_conceptId: { childId, conceptId: q.conceptId } },
          create: { childId, conceptId: q.conceptId, pMastery: p, evidence },
          update: { pMastery: p, evidence },
        });
        return { p, evidence };
      });
      return this.result(isCorrect, q, mastery);
    } catch (e) {
      // two identical retries racing: the unique (childId, clientId) lets one win; the other reports the stored outcome
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const again = await this.prisma.learnResponse.findUnique({ where: { childId_clientId: { childId, clientId: dto.clientId } } });
        if (again) return this.result(again.isCorrect, q, await this.currentMastery(childId, q.conceptId));
      }
      throw e;
    }
  }

  private async currentMastery(childId: string, conceptId: string): Promise<MasteryInfo> {
    const row = await this.prisma.learnMastery.findUnique({ where: { childId_conceptId: { childId, conceptId } } });
    return row ? { p: row.pMastery, evidence: row.evidence } : { p: DEFAULT_BKT.prior, evidence: 0 };
  }

  private result(isCorrect: boolean, q: { conceptId: string; correctIndex: number; explanation: string | null }, m: MasteryInfo) {
    return {
      isCorrect, correctIndex: q.correctIndex, explanation: q.explanation,
      mastery: { conceptId: q.conceptId, p: round(m.p), evidence: m.evidence, mastered: isMastered(m.p, m.evidence) },
    };
  }
}

const round = (n: number) => Math.round(n * 1000) / 1000;
