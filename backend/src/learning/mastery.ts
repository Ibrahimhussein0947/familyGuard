/**
 * Bayesian Knowledge Tracing (BKT), kept as pure functions so every number can be reproduced by hand and tested.
 *
 * Each concept has a hidden state "the student knows it". After every answer we update the probability that the state is
 * true: first from the evidence (a correct answer may be a guess, a wrong one may be a slip), then allow for learning.
 *
 * The parameters are generic defaults, NOT fitted to our students. They must be re-fitted (and the model compared with
 * simpler baselines on held-out data) once real responses exist. Time spent never enters the estimate.
 */
export interface BktParams { prior: number; learn: number; slip: number; guess: number }

export const DEFAULT_BKT: BktParams = { prior: 0.3, learn: 0.15, slip: 0.1, guess: 0.2 };

/** A concept counts as mastered only with high probability AND enough answers behind it. */
export const MASTERY_THRESHOLD = 0.9;
export const MIN_EVIDENCE = 3;

export function bktUpdate(p: number, correct: boolean, params: BktParams = DEFAULT_BKT): number {
  const { slip, guess, learn } = params;
  const posterior = correct
    ? (p * (1 - slip)) / (p * (1 - slip) + (1 - p) * guess)
    : (p * slip) / (p * slip + (1 - p) * (1 - guess));
  return posterior + (1 - posterior) * learn;
}

export function isMastered(p: number, evidence: number): boolean {
  return p >= MASTERY_THRESHOLD && evidence >= MIN_EVIDENCE;
}
