/** Turning stored questions into an exam paper and marking the answers. Pure, so it is unit tested. */
import { shuffle } from './lessons';
import type { Label } from './skill-progress';

export interface ExamQuestion {
  type: 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'MATCHING' | 'SHORT_ANSWER' | 'ESSAY';
  topic: string; text: string; why: string;
  options: string[]; // choices; for matching, the right-hand sides in shuffled order
  left?: string[]; // matching: the left-hand sides
  answer?: number; // right choice
  accept?: string; // short answer: "Oxygen | O2"; essay: what a good answer contains
  pairs?: string[]; // matching: the right side of each left side
  unverified?: boolean; // nobody has confirmed an answer: shown, never marked
  label?: Label; // the skill it tests; never sent to the phone
  from?: string; // where the question comes from, so practice is never mistaken for a past paper
}
export interface Given { choice?: number; text?: string; pairs?: string[] }

const same = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.!?።]+$/u, '').trim();

export function origin(q: { origin?: string; examYear?: number | null; examType?: string | null; number?: string | null }) {
  if (q.origin === 'AI_GENERATED') return 'AI practice question';
  if (q.origin !== 'ORIGINAL') return 'Practice question';
  return [q.examType ?? 'Examination', q.examYear, q.number && `question ${q.number}`].filter(Boolean).join(', ');
}

interface BankRow {
  type: string; topic: string; text: string; explanation: string; options: string[]; answerIndex: number | null; answerText: string | null;
  id?: string; language?: string; skillId?: string | null; optionMistakes?: string[];
  answerStatus?: string; origin?: string; examYear?: number | null; examType?: string | null; number?: string | null;
}

export function fromBankRow(q: BankRow, rand = Math.random): ExamQuestion {
  const base = { type: q.type as ExamQuestion['type'], topic: q.topic, text: q.text, why: q.explanation, ...(q.origin ? { from: origin(q) } : {}) };
  // the choices of an unanswered question keep the paper's order: there is no right one to move
  if (q.answerStatus === 'UNVERIFIED') return { ...base, options: q.options, unverified: true };
  if (q.type === 'MULTIPLE_CHOICE' || q.type === 'TRUE_FALSE') {
    // the mistake labels go by position, so they are moved together with the options
    const places = q.options.map((_, i) => i);
    const order = q.type === 'TRUE_FALSE' ? places : shuffle(places, rand);
    const label = q.skillId ? { label: { questionId: q.id!, skillId: q.skillId, language: q.language!, mistakes: order.map((i) => q.optionMistakes?.[i] ?? '') } } : {};
    return { ...base, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answerIndex!), ...label };
  }
  if (q.type === 'MATCHING') {
    const split = q.options.map((o) => o.split('=').map((s) => s.trim()));
    const pairs = split.map((p) => p[1]);
    return { ...base, left: split.map((p) => p[0]), pairs, options: shuffle(pairs, rand) };
  }
  return { ...base, options: [], accept: q.answerText ?? '' };
}

/** What the child's phone gets: never the answers. */
export const paper = (questions: ExamQuestion[]) => questions.map(({ type, text, options, left, from }) => ({ type, text, options, ...(left ? { left } : {}), ...(from ? { from } : {}) }));

/** true or false, or null for an essay: a computer does not mark those here. */
export function mark(q: ExamQuestion, given: Given | undefined): boolean | null {
  if (q.type === 'ESSAY' || q.unverified) return null;
  if (q.type === 'MATCHING') return q.pairs!.every((p, i) => given?.pairs?.[i] === p);
  if (q.type === 'SHORT_ANSWER') return !!given?.text?.trim() && q.accept!.split('|').some((a) => same(a) === same(given.text!));
  return given?.choice === q.answer;
}

export const rightAnswer = (q: ExamQuestion) =>
  q.unverified ? 'No verified answer is available for this question'
  : q.type === 'MATCHING' ? q.left!.map((l, i) => `${l} = ${q.pairs![i]}`).join(', ')
    : q.type === 'SHORT_ANSWER' ? q.accept!.split('|')[0].trim()
      : q.type === 'ESSAY' ? q.accept!
        : q.options[q.answer!];

/** How each topic went in one paper, best first. */
export function topicReport(results: { topic: string; correct: boolean }[]) {
  const topics = new Map<string, { topic: string; correct: number; of: number }>();
  for (const r of results) {
    const t = topics.get(r.topic) ?? { topic: r.topic, correct: 0, of: 0 };
    topics.set(r.topic, { topic: r.topic, correct: t.correct + Number(r.correct), of: t.of + 1 });
  }
  return [...topics.values()].sort((a, b) => b.correct / b.of - a.correct / a.of || b.of - a.of);
}
