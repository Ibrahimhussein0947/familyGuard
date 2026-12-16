import { PrismaClient } from '@prisma/client';

/**
 * A small SAMPLE curriculum so the learning pages have something to show: Grade 10 algebra, 6 concepts, 16 questions.
 * Written for demonstration and tests. It has NOT been reviewed by a teacher and is not tied to any national
 * curriculum: real content is imported by an administrator (the schema is curriculum-agnostic).
 */
type Q = { stem: string; options: string[]; correct: number; difficulty: 1 | 2 | 3; why: string };
type C = { name: string; requires?: string[]; questions: Q[] };
type T = { name: string; concepts: C[] };

export const SAMPLE_CODE = 'math-g10-sample';

const TOPICS: T[] = [
  { name: 'Linear equations', concepts: [
    { name: 'One-step equations', questions: [
      { stem: 'Solve: x + 7 = 12', options: ['3', '5', '19', '-5'], correct: 1, difficulty: 1, why: 'Subtract 7 from both sides: x = 12 - 7 = 5.' },
      { stem: 'Solve: 4x = 28', options: ['7', '24', '32', '112'], correct: 0, difficulty: 1, why: 'Divide both sides by 4: x = 28 / 4 = 7.' },
      { stem: 'Solve: x / 3 = 6', options: ['2', '9', '18', '3'], correct: 2, difficulty: 2, why: 'Multiply both sides by 3: x = 6 x 3 = 18.' },
    ] },
    { name: 'Two-step equations', requires: ['One-step equations'], questions: [
      { stem: 'Solve: 2x + 3 = 11', options: ['4', '7', '5', '14'], correct: 0, difficulty: 1, why: 'Subtract 3: 2x = 8. Divide by 2: x = 4.' },
      { stem: 'Solve: 5x - 4 = 21', options: ['3', '5', '17/5', '25'], correct: 1, difficulty: 2, why: 'Add 4: 5x = 25. Divide by 5: x = 5.' },
      { stem: 'Solve: x/2 + 1 = 6', options: ['5', '10', '12', '14'], correct: 1, difficulty: 2, why: 'Subtract 1: x/2 = 5. Multiply by 2: x = 10.' },
    ] },
    { name: 'Variables on both sides', requires: ['Two-step equations'], questions: [
      { stem: 'Solve: 3x + 2 = x + 10', options: ['2', '4', '6', '8'], correct: 1, difficulty: 1, why: 'Subtract x and 2 from both sides: 2x = 8, so x = 4.' },
      { stem: 'Solve: 7x - 5 = 4x + 10', options: ['3', '5', '15', '10'], correct: 1, difficulty: 2, why: 'Subtract 4x and add 5: 3x = 15, so x = 5.' },
      { stem: 'Solve: 2(x + 3) = 3x - 1', options: ['5', '7', '-7', '1'], correct: 1, difficulty: 3, why: 'Expand: 2x + 6 = 3x - 1. Move terms: 7 = x.' },
    ] },
  ] },
  { name: 'Quadratic equations', concepts: [
    { name: 'Factoring quadratics', requires: ['Two-step equations'], questions: [
      { stem: 'Factor: x^2 + 5x + 6', options: ['(x+2)(x+3)', '(x+1)(x+6)', '(x-2)(x-3)', '(x+5)(x+1)'], correct: 0, difficulty: 1, why: 'Find two numbers that multiply to 6 and add to 5: 2 and 3.' },
      { stem: 'Factor: x^2 - 9', options: ['(x-3)(x-3)', '(x+3)(x-3)', '(x-9)(x+1)', '(x+9)(x-1)'], correct: 1, difficulty: 2, why: 'A difference of squares: a^2 - b^2 = (a + b)(a - b).' },
    ] },
    { name: 'Solving by factoring', requires: ['Factoring quadratics'], questions: [
      { stem: 'Solve: x^2 - 5x + 6 = 0', options: ['x = 2 or x = 3', 'x = -2 or x = -3', 'x = 1 or x = 6', 'x = 5 or x = 6'], correct: 0, difficulty: 1, why: 'Factor: (x - 2)(x - 3) = 0, so x = 2 or x = 3.' },
      { stem: 'Solve: x^2 - 16 = 0', options: ['x = 4 only', 'x = 4 or x = -4', 'x = 8', 'x = 8 or x = -8'], correct: 1, difficulty: 2, why: '(x + 4)(x - 4) = 0 gives x = -4 or x = 4.' },
    ] },
    { name: 'The quadratic formula', requires: ['Solving by factoring'], questions: [
      { stem: 'For ax^2 + bx + c = 0, which formula gives x?', options: ['(-b ± sqrt(b^2 - 4ac)) / 2a', '(b ± sqrt(b^2 - 4ac)) / 2a', '(-b ± sqrt(b^2 + 4ac)) / 2a', '(-b ± sqrt(b^2 - 4ac)) / a'], correct: 0, difficulty: 1, why: 'The standard quadratic formula has -b, b^2 - 4ac under the root, and 2a below.' },
      { stem: 'How many real solutions does x^2 + 4x + 4 = 0 have?', options: ['none', 'exactly one', 'exactly two', 'infinitely many'], correct: 1, difficulty: 2, why: 'The discriminant is 4^2 - 4(1)(4) = 0, so there is one repeated solution, x = -2.' },
      { stem: 'Solve with the formula: x^2 - 2x - 3 = 0', options: ['x = 3 or x = -1', 'x = -3 or x = 1', 'x = 1 or x = 3', 'x = 3 only'], correct: 0, difficulty: 3, why: 'Discriminant = 4 + 12 = 16, so x = (2 ± 4) / 2 = 3 or -1.' },
    ] },
  ] },
];

/** Idempotent: does nothing if the sample subject already exists. Returns the subject id. */
export async function seedSampleCurriculum(prisma: PrismaClient): Promise<string> {
  const existing = await prisma.learnSubject.findUnique({ where: { code: SAMPLE_CODE } });
  if (existing) return existing.id;
  return prisma.$transaction(async (tx) => {
    const subject = await tx.learnSubject.create({ data: { code: SAMPLE_CODE, name: 'Mathematics (sample)', level: 'grade-10', curriculum: 'sample' } });
    const ids = new Map<string, string>();
    let ti = 0;
    for (const t of TOPICS) {
      const topic = await tx.learnTopic.create({ data: { subjectId: subject.id, name: t.name, position: ti++ } });
      let ci = 0;
      for (const c of t.concepts) {
        const concept = await tx.learnConcept.create({ data: { topicId: topic.id, name: c.name, position: ci++ } });
        ids.set(c.name, concept.id);
        for (const q of c.questions) {
          await tx.learnQuestion.create({ data: { conceptId: concept.id, stem: q.stem, options: q.options, correctIndex: q.correct, difficulty: q.difficulty, explanation: q.why } });
        }
      }
    }
    for (const t of TOPICS) for (const c of t.concepts) for (const r of c.requires ?? []) {
      await tx.learnConceptPrereq.create({ data: { conceptId: ids.get(c.name)!, requiresId: ids.get(r)! } });
    }
    return subject.id;
  });
}
