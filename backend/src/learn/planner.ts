/** A week of study worked out from results: spaced review, weak topics first, subjects with an exam coming first. Pure. */
export interface TopicState { subject: string; topic: string; percent: number; level: string; sets: number; last: number /* day, ms */ }
export interface Task { subject: string; topic: string; why: 'WEAK' | 'REVIEW' | 'NEW' | 'EXAM' }
const DAY = 86_400_000;
export const MINUTES_PER_TASK = 15;
export const MAX_TASKS = 4; // more in a day is not realistic for a school child
const EXAM_WINDOW = 14 * DAY;

/** Spaced repetition: the better a topic is known, the longer before it comes back. */
export const gap = (s: { level: string; sets: number; percent: number }) =>
  s.percent < 60 ? 1 : s.level === 'STRONG' ? (s.sets >= 4 ? 14 : 7) : 3;

export const tasksPerDay = (minutes: number) => Math.min(MAX_TASKS, Math.max(1, Math.floor(minutes / MINUTES_PER_TASK)));

export function weekPlan(today: number, minutes: number, exams: { subject: string; date: string }[], topics: Record<string, string[]>, states: TopicState[]) {
  const key = (t: { subject: string; topic: string }) => `${t.subject}|${t.topic}`;
  const due = new Map(states.map((s) => [key(s), s.last + gap(s) * DAY]));
  const planned = new Map<string, number>(); // the last day each topic was put in this plan
  const unseen = Object.entries(topics).flatMap(([subject, list]) => list.map((topic) => ({ subject, topic }))).filter((t) => !due.has(key(t)));
  // unseen topics take turns by subject, so one day is not all the same subject
  unseen.sort((a, b) => topics[a.subject].indexOf(a.topic) - topics[b.subject].indexOf(b.topic));
  let next = 0;

  return Array.from({ length: 7 }, (_, i) => {
    const day = today + i * DAY;
    const soon = new Set(exams.filter((e) => { const at = Date.parse(e.date); return at >= day && at - day <= EXAM_WINDOW; }).map((e) => e.subject));
    const tasks: Task[] = [];
    const room = () => tasks.length < tasksPerDay(minutes);
    const add = (t: { subject: string; topic: string }, why: Task['why'], again: number) => {
      tasks.push({ subject: t.subject, topic: t.topic, why });
      due.set(key(t), day + again * DAY);
      planned.set(key(t), day);
    };

    const ready = states
      .filter((s) => (due.get(key(s))! <= day) || (soon.has(s.subject) && day - (planned.get(key(s)) ?? s.last) >= 2 * DAY))
      .sort((a, b) => Number(soon.has(b.subject)) - Number(soon.has(a.subject)) || a.percent - b.percent || due.get(key(a))! - due.get(key(b))!);
    for (const s of ready) if (room()) add(s, soon.has(s.subject) ? 'EXAM' : s.percent < 60 ? 'WEAK' : 'REVIEW', gap(s));

    // then new work: an exam subject's topics before the others
    const fresh = [...unseen.filter((t) => soon.has(t.subject)), ...unseen.filter((t) => !soon.has(t.subject))];
    for (let n = 0; n < fresh.length && room(); n++) {
      const t = fresh[(next + n) % fresh.length];
      if (!planned.has(key(t))) add(t, soon.has(t.subject) ? 'EXAM' : 'NEW', 1);
    }
    next += tasksPerDay(minutes);
    return { date: new Date(day).toISOString().slice(0, 10), tasks };
  });
}

/** Achievements: each is for effort or the child's own progress, never a place compared with other children. */
export function earnedBadges(f: { sets: number; streak: number; strong: number; improved: number; exams: number; bestExam: number; goalsMet: number }) {
  const rules: [string, boolean][] = [
    ['FIRST_PRACTICE', f.sets >= 1], ['TEN_SETS', f.sets >= 10], ['STREAK_3', f.streak >= 3], ['STREAK_7', f.streak >= 7],
    ['STRONG_TOPIC', f.strong >= 1], ['IMPROVED', f.improved >= 1], ['FIRST_EXAM', f.exams >= 1], ['EXAM_80', f.bestExam >= 80], ['GOAL_MET', f.goalsMet >= 1],
  ];
  return rules.filter(([, ok]) => ok).map(([code]) => code);
}

export interface PathTopic { topic: string; asked: number; years: number; lessons: number; questions: number; level: string | null }

/**
 * The order to learn a subject in: what past examinations asked most comes first, and every other topic still follows,
 * so nothing is left out because it was not examined. "NOW" is the first topic not yet strong that there is something to do for.
 */
export function learningPath(topics: PathTopic[], minQuestions: number) {
  const ordered = [...topics].sort((a, b) => b.asked - a.asked || b.years - a.years); // ties keep the curriculum's order
  const ready = (t: PathTopic) => t.lessons > 0 || t.questions >= minQuestions;
  const now = ordered.findIndex((t) => t.level !== 'STRONG' && ready(t));
  return ordered.map((t, i) => ({
    ...t, lesson: t.lessons > 0, practice: t.questions >= minQuestions,
    status: t.level === 'STRONG' ? 'DONE' as const : i === now ? 'NOW' as const : ready(t) ? 'LATER' as const : 'WAITING' as const,
  }));
}
