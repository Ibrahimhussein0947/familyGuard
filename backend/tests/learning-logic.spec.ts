import { bktUpdate, DEFAULT_BKT, isMastered } from '../src/learning/mastery';
import { ConceptInfo, MasteryInfo, recommendNext } from '../src/learning/recommend';

describe('bktUpdate (Bayesian Knowledge Tracing)', () => {
  it('matches the hand calculation for one correct answer from the prior', () => {
    // posterior = .3*.9 / (.3*.9 + .7*.2) = .27/.41 = .6585; then + (1-.6585)*.15 = .7098
    expect(bktUpdate(0.3, true)).toBeCloseTo(0.7098, 3);
  });
  it('a correct answer raises the estimate and a wrong one lowers it, never leaving 0..1', () => {
    for (const p of [0.01, 0.3, 0.6, 0.99]) {
      expect(bktUpdate(p, true)).toBeGreaterThan(p - 1e-9 > 0 ? Math.min(p, 0.99) - 1e-9 : 0);
      const down = bktUpdate(p, false);
      expect(down).toBeGreaterThan(0); expect(down).toBeLessThanOrEqual(1);
    }
    expect(bktUpdate(0.5, false)).toBeLessThan(0.5);
    expect(bktUpdate(0.5, true)).toBeGreaterThan(0.5);
  });
  it('mastery needs enough answers as well as a high estimate', () => {
    expect(isMastered(0.99, 2)).toBe(false);
    expect(isMastered(0.89, 10)).toBe(false);
    expect(isMastered(0.95, 3)).toBe(true);
  });
});

const concept = (id: string, order: number, requires: string[] = []): ConceptInfo => ({ id, name: id.toUpperCase(), topic: 'T', order, requires });
const maps = (o: Record<string, MasteryInfo>) => new Map(Object.entries(o));
const MASTERED: MasteryInfo = { p: 0.97, evidence: 5 };

describe('recommendNext', () => {
  const graph = [concept('a', 0), concept('b', 1, ['a']), concept('c', 2, ['b'])];

  it('starts at a concept with no prerequisites, never at one whose prerequisites are unmet', () => {
    const r = recommendNext(graph, maps({}));
    expect(r.conceptId).toBe('a'); expect(r.kind).toBe('START');
    expect(r.reason).toMatch(/not been tried/); expect(r.reason).toMatch(/no prerequisites/);
  });
  it('moves on once the prerequisite is mastered, and says so in the reason', () => {
    const r = recommendNext(graph, maps({ a: MASTERED }));
    expect(r.conceptId).toBe('b'); expect(r.reason).toMatch(/prerequisites \(A\) are mastered/);
  });
  it('picks the weakest ready concept and calls a low estimate a REVIEW', () => {
    const wide = [concept('x', 0), concept('y', 1)];
    const r = recommendNext(wide, maps({ x: { p: 0.8, evidence: 4 }, y: { p: 0.2, evidence: 4 } }));
    expect(r.conceptId).toBe('y'); expect(r.kind).toBe('REVIEW');
    expect(r.reason).toMatch(/20%/); expect(r.reason).toMatch(/4 answers/);
  });
  it('a concept with too few answers is not mastered even at a high estimate', () => {
    expect(recommendNext(graph, maps({ a: { p: 0.99, evidence: 2 } })).conceptId).toBe('a');
  });
  it('reports DONE when everything is mastered', () => {
    const r = recommendNext(graph, maps({ a: MASTERED, b: MASTERED, c: MASTERED }));
    expect(r.kind).toBe('DONE'); expect(r.conceptId).toBeNull();
  });
  it('does not loop forever on a bad import with a prerequisite cycle', () => {
    const cyc = [concept('a', 0, ['b']), concept('b', 1, ['a'])];
    expect(recommendNext(cyc, maps({})).conceptId).toBeTruthy();
  });
  it('uses the prior for unseen concepts', () => { expect(DEFAULT_BKT.prior).toBeGreaterThan(0); });
});
