/** How well each topic is known, from practice results only, never from time spent. Pure, so it is unit tested. */
export interface Result { subject: string; topic: string; correct: number; of: number; at: number }
export type Level = 'STARTED' | 'NEEDS_PRACTICE' | 'GETTING_THERE' | 'STRONG';
export const MIXED = 'Mixed practice'; // questions from the built-in bank that belong to no single topic

const RECENT = 5; // old mistakes stop counting once newer sets replace them

export const percent = (list: Result[]) => {
  const of = list.reduce((n, r) => n + r.of, 0);
  return of ? Math.round((100 * list.reduce((n, r) => n + r.correct, 0)) / of) : null;
};

/** One set is not enough to call a topic weak or strong. */
export const level = (sets: number, pct: number): Level => (sets < 2 ? 'STARTED' : pct >= 80 ? 'STRONG' : pct >= 60 ? 'GETTING_THERE' : 'NEEDS_PRACTICE');

export function topicLevels(results: Result[]) {
  const groups = new Map<string, Result[]>();
  for (const r of results.filter((x) => x.topic !== MIXED).sort((a, b) => a.at - b.at)) {
    const key = `${r.subject}|${r.topic}`;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()].map((all) => {
    const recent = all.slice(-RECENT);
    const pct = percent(recent)!;
    return { subject: all[0].subject, topic: all[0].topic, sets: all.length, percent: pct, level: level(all.length, pct) };
  });
}

/**
 * Which difficulty to ask first on a topic, from its latest scored sets (newest first): harder after success, easier after
 * struggle. Null before the first set, when nothing is known.
 */
export function difficultyOrder(latest: { correct: number; of: number }[]): string[] | null {
  const recent = latest.slice(0, 2);
  const of = recent.reduce((n, r) => n + r.of, 0);
  if (!of) return null;
  const pct = (100 * recent.reduce((n, r) => n + r.correct, 0)) / of;
  if (pct >= 80) return ['HARD', 'MEDIUM', 'EASY'];
  return pct < 60 ? ['EASY', 'MEDIUM', 'HARD'] : ['MEDIUM', 'EASY', 'HARD'];
}

/** Topics done at least twice in this period that scored clearly higher than in the period before. */
export function improved(now: Result[], before: Result[]) {
  return topicLevels(now).filter((t) => {
    const same = (r: Result) => r.subject === t.subject && r.topic === t.topic;
    const was = percent(before.filter(same));
    return t.sets >= 2 && was !== null && percent(now.filter(same))! >= was + 10;
  }).map((t) => ({ subject: t.subject, topic: t.topic }));
}
