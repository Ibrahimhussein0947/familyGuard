/** A goal with a date ("fractions by March") and the weeks leading to it. Pure, so it is unit tested. */
const DAY = 86_400_000;
const WEEK = 7 * DAY;
/** More new skills than this a week is a lot for a school child. A starting guess. */
export const MANY_A_WEEK = 2;

export interface Item { name: string; done: boolean }

/** The order to learn the skills in: what a skill needs comes before it, otherwise the curriculum's order. */
export function teachingOrder<T extends { id: string; position: number; needs: string[] }>(skills: T[]): T[] {
  const sorted = [...skills].sort((a, b) => a.position - b.position);
  const seen = new Set<string>();
  const out: T[] = [];
  const add = (s: T) => {
    if (seen.has(s.id)) return;
    seen.add(s.id);
    sorted.filter((n) => s.needs.includes(n.id)).forEach(add);
    out.push(s);
  };
  sorted.forEach(add);
  return out;
}

/**
 * What is left, shared over the weeks left. Weeks count from the day the goal was set, and the list is worked out afresh each
 * time, so what was learned drops out and what was not moves on. A week with nothing new is for revision. When `whole` the
 * topic has no skills to split it into, and every week practises it.
 */
export function roadmap(items: Item[], start: number, by: number, today: number, whole = false) {
  const left = items.filter((i) => !i.done).map((i) => i.name);
  const state = !left.length ? 'REACHED' as const : today > by ? 'PASSED' as const : 'GOING' as const;
  const first = start + Math.floor(Math.max(0, today - start) / WEEK) * WEEK;
  const count = state === 'GOING' ? Math.floor((by - first) / WEEK) + 1 : 0;
  const weeks = Array.from({ length: count }, (_, i) => ({
    from: date(first + i * WEEK), to: date(Math.min(by, first + i * WEEK + 6 * DAY)),
    // earlier weeks take the larger share
    learn: whole ? left : left.slice(Math.ceil((i * left.length) / count), Math.ceil(((i + 1) * left.length) / count)),
  }));
  return { state, done: items.length - left.length, total: items.length, tight: !whole && count > 0 && left.length / count > MANY_A_WEEK, weeks };
}

const date = (ms: number) => new Date(ms).toISOString().slice(0, 10);
