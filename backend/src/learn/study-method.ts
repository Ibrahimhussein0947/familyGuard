/**
 * Which way of studying has gone best for one pupil: reading the lesson, watching the picture video, or going straight to
 * practice. Judged only by the practice that followed, so it is a rough guide and not a fact about the pupil. Pure.
 */
export type Method = 'LESSON' | 'VIDEO' | 'PRACTICE';
export const METHODS: Method[] = ['LESSON', 'VIDEO', 'PRACTICE'];
export const TRIES_NEEDED = 3; // starting guesses, to adjust after a trial
export const BETTER_BY = 10; // percentage points

export interface Row { kind: string; subject: string; topic: string; correct: number | null; of: number; day: number; at: number; method?: string }

export function bestMethod(rows: Row[]) {
  const tried = new Map<Method, { right: number; of: number; tries: number }>();
  const since = new Map<string, { day: number; video: boolean }>(); // studied since the last practice on that topic
  for (const r of [...rows].sort((a, b) => a.at - b.at)) {
    const key = `${r.subject}|${r.topic}`;
    if (r.kind === 'STUDY') {
      const before = since.get(key);
      since.set(key, { day: r.day, video: r.method === 'VIDEO' || (before?.day === r.day && before.video) });
    } else if (r.kind === 'PRACTICE' && r.correct !== null) {
      const studied = since.get(key);
      since.delete(key);
      // the video is watched from the lesson page, so watching it counts as the video way
      const method: Method = studied?.day === r.day ? (studied.video ? 'VIDEO' : 'LESSON') : 'PRACTICE';
      const t = tried.get(method) ?? { right: 0, of: 0, tries: 0 };
      tried.set(method, { right: t.right + r.correct, of: t.of + r.of, tries: t.tries + 1 });
    }
  }
  const scores = METHODS.flatMap((method) => {
    const t = tried.get(method);
    return t ? [{ method, tries: t.tries, percent: Math.round((100 * t.right) / t.of) }] : [];
  });
  // nothing is said until two ways have been tried often enough and one is clearly ahead
  const enough = scores.filter((s) => s.tries >= TRIES_NEEDED).sort((a, b) => b.percent - a.percent);
  const best = enough.length >= 2 && enough[0].percent - enough[1].percent >= BETTER_BY ? enough[0].method : null;
  return { best, scores };
}
