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
