/**
 * MindVault, Logic Gates world: each switch flips some lamps, and the vault opens when every lamp is lit.
 * The rules only, with no database, so they can be tested on their own.
 */
export const LEVELS = 200;

/** What the phone is sent. `par` is the fewest presses that open the vault. */
export interface Puzzle { world: 'logic-gates'; level: number; lamps: number; switches: number[][]; lit: boolean[]; par: number }
/** `s` is the switch pressed, `t` the milliseconds since the puzzle appeared. */
export interface Move { s: number; t: number }

/** Returns a whole number from 0 to below n. */
export type Random = (n: number) => number;

/** Nobody presses two switches closer together than this. */
export const MIN_GAP_MS = 80;
/** A press can be stamped a little later than the server's clock allows. */
export const CLOCK_SLACK_MS = 2000;
export const MAX_MOVES = 200;

const flip = (lit: number, mask: number) => lit ^ mask;
const bits = (n: number) => n.toString(2).split('1').length - 1;

/** Fewest presses from `lit` to all lit, or null if it cannot be done. Pressing a switch twice undoes it, so sets are enough. */
function fewest(masks: number[], lit: number, all: number): number | null {
  let best: number | null = null;
  for (let set = 0; set < 1 << masks.length; set++) {
    const end = masks.reduce((state, m, i) => (set & (1 << i) ? flip(state, m) : state), lit);
    if (end === all && (best === null || bits(set) < best)) best = bits(set);
  }
  return best;
}

export function makePuzzle(level: number, random: Random): Puzzle {
  const lamps = Math.min(4 + Math.floor((level - 1) / 40), 8);
  const presses = Math.min(2 + Math.floor((level - 1) / 30), lamps - 1);
  const all = (1 << lamps) - 1;
  const pick = (count: number, from: number) => {
    const left = Array.from({ length: from }, (_, i) => i);
    return Array.from({ length: count }, () => left.splice(random(left.length), 1)[0]);
  };
  for (;;) {
    // switch i always flips lamp i, and one or two others
    const switches = Array.from({ length: lamps }, (_, i) =>
      [i, ...pick(1 + (level > 20 ? random(2) : 0), lamps - 1).map((j) => (j >= i ? j + 1 : j))].sort((a, b) => a - b));
    const masks = switches.map((s) => s.reduce((m, lamp) => m | (1 << lamp), 0));
    // made by pressing from the open vault, so it can always be opened again
    const lit = pick(presses, lamps).reduce((state, i) => flip(state, masks[i]), all);
    if (lit === all) continue;
    return { world: 'logic-gates', level, lamps, switches, lit: Array.from({ length: lamps }, (_, i) => !!(lit & (1 << i))), par: fewest(masks, lit, all)! };
  }
}

/** Plays the presses again on the server's own copy of the puzzle. Nothing the phone says about the result is trusted. */
export function verify(puzzle: Puzzle, moves: Move[], elapsedMs: number): { stars: number } | { reason: string } {
  if (!moves.length || moves.length > MAX_MOVES) return { reason: 'MOVE_COUNT' };
  const lit = [...puzzle.lit];
  let last = 0;
  for (const [i, m] of moves.entries()) {
    if (!puzzle.switches[m.s]) return { reason: 'NO_SUCH_SWITCH' };
    if (i > 0 && m.t - last < MIN_GAP_MS) return { reason: 'TOO_FAST' };
    if (m.t < 0 || m.t > elapsedMs + CLOCK_SLACK_MS) return { reason: 'BAD_TIME' };
    // the game ends the moment the vault opens
    if (lit.every(Boolean)) return { reason: 'MOVES_AFTER_OPEN' };
    for (const lamp of puzzle.switches[m.s]) lit[lamp] = !lit[lamp];
    last = m.t;
  }
  if (!lit.every(Boolean)) return { reason: 'NOT_SOLVED' };
  // accuracy first, then speed; finishing always earns one star
  if (moves.length === puzzle.par && last <= 5000 + puzzle.par * 4000) return { stars: 3 };
  return { stars: moves.length <= puzzle.par + 2 ? 2 : 1 };
}
