/** Flashcards from staff-approved questions, repeated at growing intervals. Pure, so it is unit tested. */
const DAY = 86_400_000;
export const GAPS = [1, 3, 7, 14, 30]; // days until a card comes back, by how many times running it was known
export const NEW_A_DAY = 10; // starting guesses
export const SET_SIZE = 20;

/** A card known moves a box up and waits longer; one not known starts again tomorrow. `box` is null for a new card. */
export function reviewed(box: number | null, knew: boolean, today: number) {
  const next = knew ? Math.min(GAPS.length, (box ?? 0) + 1) : 0;
  return { box: next, due: new Date(today + GAPS[Math.max(0, next - 1)] * DAY) };
}

export interface Source { type: string; text: string; options: string[]; answerIndex: number | null; answerText: string | null }

/** The two sides of a card, or null when the question only makes sense with its choices in front of the pupil. */
export function sides(q: Source): { front: string; back: string } | null {
  if (q.type === 'SHORT_ANSWER') return q.answerText ? { front: q.text, back: q.answerText } : null;
  const answer = q.answerIndex === null ? undefined : q.options[q.answerIndex];
  if (answer === undefined) return null;
  if (q.type === 'TRUE_FALSE') return { front: `True or false? ${q.text}`, back: answer };
  if (q.type !== 'MULTIPLE_CHOICE' || /\b(which of|of these|of the following|following|below|choose)\b/i.test(q.text)) return null;
  return { front: q.text, back: answer };
}
