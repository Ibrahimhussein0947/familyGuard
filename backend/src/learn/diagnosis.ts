/** Why a pupil gets a skill wrong, from their answers to labelled questions. Pure, so it is unit tested. */
export interface SkillAnswer { correct: boolean; mistakeId: string | null; questionId: string; day: number /* ms */ }
export type SkillState = 'NOT_ENOUGH' | 'HAS_MISTAKE' | 'NEEDS_PRACTICE' | 'PRACTISING' | 'TO_CHECK' | 'SECURE';
export interface Diagnosis { state: SkillState; mistakeId: string | null }

// starting guesses, to adjust after the pilot
export const ENOUGH = 3;
export const RECENT = 5;
export const REPEATS = 2;
export const IN_A_ROW = 3;
export const CHECK_AFTER_DAYS = 3;
export const PASS_SHARE = 0.6;
const DAY = 86_400_000;

/** `answers` are one pupil's answers for one skill, oldest first. */
export function diagnose(answers: SkillAnswer[]): Diagnosis {
  const is = (state: SkillState, mistakeId: string | null = null) => ({ state, mistakeId });
  if (answers.length < ENOUGH) return is('NOT_ENOUGH');

  // The unbroken run of right answers at the end comes first: it shows that earlier mistakes are behind the pupil.
  const run = answers.slice(answers.map((a) => a.correct).lastIndexOf(false) + 1);
  const seen = new Set<string>();
  const learned = run.findIndex((a, i) => { seen.add(a.questionId); return i + 1 >= IN_A_ROW && seen.size >= 2; });
  if (learned >= 0) {
    const due = run[learned].day + CHECK_AFTER_DAYS * DAY;
    return is(run.some((a) => a.day >= due) ? 'SECURE' : 'TO_CHECK');
  }

  const recent = answers.slice(-RECENT);
  const counts = new Map<string, number>();
  for (const a of recent) if (a.mistakeId) counts.set(a.mistakeId, (counts.get(a.mistakeId) ?? 0) + 1);
  let worst: string | null = null;
  // on a tie the mistake made most recently wins
  for (const [id, count] of counts) if (count >= REPEATS && count >= (counts.get(worst!) ?? 0)) worst = id;
  if (worst) return is('HAS_MISTAKE', worst);

  return is(recent.filter((a) => a.correct).length / recent.length < PASS_SHARE ? 'NEEDS_PRACTICE' : 'PRACTISING');
}

export interface SkillNode { id: string; needs: string[]; position: number }
export interface Progress extends Diagnosis { last: number /* day of the latest answer, ms */ }

const learned = (p?: Progress) => p?.state === 'TO_CHECK' || p?.state === 'SECURE';

/**
 * The skill to practise now, or null. `has` are the skills there are questions for; `from` are those being practised, when a step
 * back may lead outside them.
 * A repeated mistake comes before low scores, then a learned skill that is due to be checked again.
 * Where a struggling skill needs one that is not learned yet, that one comes first (go back a step).
 */
export function nextSkill(skills: SkillNode[], progress: Map<string, Progress>, has: Set<string>, today: number, from: Set<string> = has): string | null {
  const ordered = [...skills].sort((a, b) => a.position - b.position);
  const inState = (state: SkillState) => ordered.filter((s) => progress.get(s.id)?.state === state);
  const back = (skill: SkillNode, seen: Set<string>): string | null => {
    seen.add(skill.id);
    for (const need of ordered.filter((s) => skill.needs.includes(s.id) && !seen.has(s.id) && !learned(progress.get(s.id)))) {
      const found = back(need, seen);
      if (found) return found;
    }
    return has.has(skill.id) ? skill.id : null;
  };
  for (const skill of [...inState('HAS_MISTAKE'), ...inState('NEEDS_PRACTICE')].filter((s) => from === has || from.has(s.id))) {
    const found = back(skill, new Set());
    if (found) return found;
  }
  return inState('TO_CHECK').find((s) => from.has(s.id) && today >= progress.get(s.id)!.last + CHECK_AFTER_DAYS * DAY)?.id ?? null;
}

export type Understanding = 'SECURE' | 'LEARNED' | 'LEARNING';

/**
 * What can honestly be said about a skill, which is not the same as a mark: secure needs right answers on a later day too.
 * Null until there are enough answers to say anything.
 */
export const understanding = (state: SkillState): Understanding | null =>
  state === 'NOT_ENOUGH' ? null : state === 'SECURE' ? 'SECURE' : state === 'TO_CHECK' ? 'LEARNED' : 'LEARNING';

export const CHECK_LENGTH = 20;

/**
 * Questions for a first check of what the pupil can do: up to three a skill, the least known skills first.
 * `answered` is how many answers each skill already has.
 */
export function checkPick<T extends { skillId: string | null }>(skills: { id: string; position: number }[], answered: Map<string, number>, questions: T[]): T[] {
  const order = [...skills].sort((a, b) => (answered.get(a.id) ?? 0) - (answered.get(b.id) ?? 0) || a.position - b.position);
  return order.flatMap((s) => questions.filter((q) => q.skillId === s.id).slice(0, ENOUGH)).slice(0, CHECK_LENGTH);
}
