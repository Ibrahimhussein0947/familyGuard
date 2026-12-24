export const QUIZ_QUESTIONS = 5;
export const QUIZ_MINUTES = 10;
export const QUIZ_REWARDS_PER_DAY = 2;

export interface Question { text: string; answer: number }

/** Arithmetic fitted to the child's age. Numbers and signs only, so it reads the same in every language. */
export function makeQuestions(age: number, random: () => number = Math.random): Question[] {
  const n = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
  return Array.from({ length: QUIZ_QUESTIONS }, () => {
    if (age <= 8) {
      const a = n(1, 10), b = n(1, 10);
      return { text: `${a} + ${b}`, answer: a + b };
    }
    if (age <= 11) {
      const a = n(3, 12), b = n(3, 12);
      return { text: `${a} × ${b}`, answer: a * b };
    }
    const a = n(6, 15), b = n(6, 15), c = n(10, 60);
    return { text: `${a} × ${b} − ${c}`, answer: a * b - c };
  });
}
