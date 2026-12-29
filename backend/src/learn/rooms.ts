/** Friend challenge rooms: the questions, the points and the coins. No database here, so it can be tested alone. */
export const GAMES = ['math', 'pattern'] as const;
export type Game = (typeof GAMES)[number];
export const QUESTIONS = 8;
export const OPTIONS = 4;
export const MAX_PLAYERS = 4;
export const SECONDS = 180;
/** Rooms a day that pay coins, so two friends cannot fill their purses by playing all evening. */
export const PAID_ROOMS_A_DAY = 5;

export interface Question { ask: string; options: string[]; answer: number }
/** Returns a whole number from 0 to below n. */
export type Random = (n: number) => number;

function options(answer: number, random: Random) {
  const all = new Set([answer]);
  while (all.size < OPTIONS) all.add(Math.max(0, answer + random(11) - 5));
  const list = [...all];
  for (let i = list.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return { options: list.map(String), answer: list.indexOf(answer) };
}

export function makeQuestions(game: Game, level: number, random: Random): Question[] {
  return Array.from({ length: QUESTIONS }, () => {
    if (game === 'pattern') {
      const step = 1 + random(level * 3);
      const start = 1 + random(10);
      // from level 3 the step itself grows
      const term = (i: number) => (level < 3 ? start + step * i : start + (step * i * (i + 1)) / 2);
      return { ask: `What comes next?  ${[0, 1, 2, 3].map(term).join(', ')}, …`, ...options(term(4), random) };
    }
    const size = [10, 25, 60][level - 1];
    const a = 2 + random(size);
    const b = 2 + random(size);
    if (level >= 2 && random(2) === 0) {
      const x = 2 + random(level === 2 ? 9 : 11);
      const y = 2 + random(9);
      return { ask: `${x} × ${y} = ?`, ...options(x * y, random) };
    }
    return random(2) === 0 ? { ask: `${a} + ${b} = ?`, ...options(a + b, random) } : { ask: `${a + b} − ${a} = ?`, ...options(b, random) };
  });
}

/** 100 for a right answer and up to 50 more for a quick one. Faster than anyone can read earns no bonus. */
export const points = (right: boolean, ms: number) => (right ? 100 + (ms < 400 ? 0 : Math.max(0, 50 - Math.floor(ms / 200))) : 0);

/** First, second, third, then everyone else. Administrators set them with ARENA_COINS="100,50,25,10". */
export function coinTable(setting = process.env.ARENA_COINS): number[] {
  const set = (setting ?? '').split(',').map(Number);
  return set.length === 4 && set.every((n) => Number.isInteger(n) && n >= 0) ? set : [100, 50, 25, 10];
}

/** Equal points share a place. */
export const places = (scores: number[]) => scores.map((s) => 1 + scores.filter((o) => o > s).length);

export const AVATARS = [
  { id: 'fox', face: '🦊', price: 0 }, { id: 'cat', face: '🐱', price: 0 }, { id: 'panda', face: '🐼', price: 0 },
  { id: 'lion', face: '🦁', price: 100 }, { id: 'owl', face: '🦉', price: 150 }, { id: 'rocket', face: '🚀', price: 250 },
  { id: 'dragon', face: '🐲', price: 400 }, { id: 'unicorn', face: '🦄', price: 500 },
];
export const face = (id: string | null) => (AVATARS.find((a) => a.id === id) ?? AVATARS[0]).face;
