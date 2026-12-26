import { PrismaService } from '../common/prisma.service';
import { diagnose, Progress, SkillAnswer } from './diagnosis';

/** Where a child stands on each approved skill they have answered questions on, optionally within one subject. */
export async function skillProgress(prisma: PrismaService, childId: string, subject?: string) {
  const rows = await prisma.skillResult.findMany({ where: { childId, skill: { subject, status: 'APPROVED' } }, orderBy: { createdAt: 'asc' } });
  const bySkill = new Map<string, SkillAnswer[]>();
  for (const r of rows) bySkill.set(r.skillId, [...(bySkill.get(r.skillId) ?? []), { correct: r.correct, mistakeId: r.mistakeId, questionId: r.questionId, day: r.day.getTime() }]);
  return new Map<string, Progress>([...bySkill].map(([id, answers]) => [id, { ...diagnose(answers), last: answers[answers.length - 1].day }]));
}

/** Which skill a question tests and the mistake behind each option as shown. Kept until the question is answered. */
export interface Label { questionId: string; skillId: string; language: string; mistakes: string[] }

/**
 * What the labelled questions say about each skill, and the hint for each mistake made. `right` and `given` are option numbers.
 * A skill or mistake removed since is left out, and a skill waiting for review again gives no hint.
 */
export async function markSkills(prisma: PrismaService, childId: string, day: Date, labels: (Label | null)[] | null, right: (number | undefined)[], given: (number | undefined)[]) {
  const skills = labels ? await prisma.skill.findMany({ where: { id: { in: labels.flatMap((l) => l?.skillId ?? []) } }, include: { mistakes: true } }) : [];
  const now = Date.now();
  const hints: string[] = [];
  const results = (labels ?? []).flatMap((label, i) => {
    const skill = skills.find((s) => s.id === label?.skillId);
    if (!label || !skill) return [];
    const choice = given[i];
    const correct = choice === right[i];
    const mistake = correct || choice === undefined ? undefined : skill.mistakes.find((m) => m.id === label.mistakes[choice]);
    const hint = skill.status === 'APPROVED' ? (mistake?.pupilHint as Record<string, string> | undefined)?.[label.language] : undefined;
    if (hint) hints[i] = hint;
    // a millisecond apart, so the answers of one set keep their order
    return [{ childId, day, skillId: skill.id, questionId: label.questionId, correct, mistakeId: mistake?.id ?? null, createdAt: new Date(now + i) }];
  });
  return { results, hints };
}
