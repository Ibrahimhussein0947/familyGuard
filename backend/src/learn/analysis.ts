/** What a collection of real examination questions shows. It describes the past only: it never predicts a future paper. Pure. */
export interface Asked { topic: string; type: string; difficulty: string; examYear: number | null; marks: number | null; objective: string | null; answerStatus: string; paper: string }

export const DISCLAIMER = 'This counts what was asked in the papers added here. It does not show what a future examination will ask.';
export const UNCLASSIFIED = 'Unclassified';

const count = <T>(list: T[], key: (x: T) => string) => {
  const out: Record<string, number> = {};
  for (const x of list) out[key(x)] = (out[key(x)] ?? 0) + 1;
  return out;
};

/** `curriculumTopics` are the topics the curriculum holds, so that ones never examined show up too. */
export function analyse(questions: Asked[], curriculumTopics: string[]) {
  const total = questions.length;
  const years = [...new Set(questions.map((q) => q.examYear).filter((y): y is number => !!y))].sort();
  const classified = questions.filter((q) => q.topic !== UNCLASSIFIED);
  const names = [...new Set([...classified.map((q) => q.topic), ...curriculumTopics])];
  const average = names.length ? classified.length / names.length : 0;
  const topics = names.map((topic) => {
    const mine = classified.filter((q) => q.topic === topic);
    const inYears = [...new Set(mine.map((q) => q.examYear).filter((y): y is number => !!y))].sort();
    const representation = !mine.length ? 'not in these papers'
      : mine.length < 3 || mine.length < average / 2 ? 'limited'
        : mine.length >= average * 1.5 ? 'frequent' : 'regular';
    return {
      topic, questions: mine.length, share: total ? Math.round((100 * mine.length) / total) : 0, years: inYears,
      byYear: years.map((y) => mine.filter((q) => q.examYear === y).length), representation,
    };
  }).sort((a, b) => b.questions - a.questions || a.topic.localeCompare(b.topic));
  return {
    total, papers: new Set(questions.map((q) => q.paper)).size, years,
    formats: count(questions, (q) => q.type), difficulty: count(questions, (q) => q.difficulty),
    answers: count(questions, (q) => q.answerStatus),
    unclassified: total - classified.length,
    topics,
    limited: topics.filter((t) => t.representation === 'limited' || !t.questions).map((t) => t.topic),
    // topics asked in two or more different years
    recurring: topics.filter((t) => t.years.length >= 2).map((t) => t.topic),
    objectivesCovered: new Set(questions.map((q) => q.objective).filter(Boolean)).size,
    disclaimer: DISCLAIMER,
  };
}
