import { PrismaService } from '../common/prisma.service';
import { diagnose, Progress, SkillAnswer } from './diagnosis';

/** Where a child stands on each approved skill they have answered questions on, optionally within one subject. */
export async function skillProgress(prisma: PrismaService, childId: string, subject?: string) {
  const rows = await prisma.skillResult.findMany({ where: { childId, skill: { subject, status: 'APPROVED' } }, orderBy: { createdAt: 'asc' } });
  const bySkill = new Map<string, SkillAnswer[]>();
  for (const r of rows) bySkill.set(r.skillId, [...(bySkill.get(r.skillId) ?? []), { correct: r.correct, mistakeId: r.mistakeId, questionId: r.questionId, day: r.day.getTime() }]);
  return new Map<string, Progress>([...bySkill].map(([id, answers]) => [id, { ...diagnose(answers), last: answers[answers.length - 1].day }]));
}
