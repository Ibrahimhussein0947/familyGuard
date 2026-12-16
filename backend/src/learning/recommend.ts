import { DEFAULT_BKT, isMastered } from './mastery';

export interface ConceptInfo { id: string; name: string; topic: string; order: number; requires: string[] }
export interface MasteryInfo { p: number; evidence: number }

export type RecommendationKind = 'START' | 'REVIEW' | 'PRACTICE' | 'DONE';
export interface Recommendation { kind: RecommendationKind; conceptId: string | null; reason: string }

const pct = (p: number) => `${Math.round(p * 100)}%`;

/**
 * Choose what to study next. Rules (all visible to the guardian, in the returned reason):
 *  1. Only concepts that are not yet mastered, and whose prerequisites ARE mastered, are candidates. A student is never
 *     sent to a concept before its prerequisites.
 *  2. Among candidates, the weakest first (lowest estimate); ties follow curriculum order.
 *  3. kind: START if never answered, REVIEW if the estimate is low, otherwise PRACTICE.
 */
export function recommendNext(concepts: ConceptInfo[], mastery: Map<string, MasteryInfo>): Recommendation {
  const get = (id: string): MasteryInfo => mastery.get(id) ?? { p: DEFAULT_BKT.prior, evidence: 0 };
  const done = (id: string) => { const m = get(id); return isMastered(m.p, m.evidence); };
  const byId = new Map(concepts.map((c) => [c.id, c]));

  const open = concepts.filter((c) => !done(c.id));
  if (!open.length) return { kind: 'DONE', conceptId: null, reason: 'Every concept in this subject is mastered.' };

  const ready = open.filter((c) => c.requires.every((r) => !byId.has(r) || done(r)));
  // With an acyclic prerequisite graph some open concept is always ready; if a bad import made a cycle, fall back to all.
  const pool = ready.length ? ready : open;
  const pick = [...pool].sort((a, b) => get(a.id).p - get(b.id).p || a.order - b.order)[0];
  const m = get(pick.id);

  const prereqNames = pick.requires.map((r) => byId.get(r)?.name).filter((n): n is string => !!n);
  const because = prereqNames.length ? ` Its prerequisites (${prereqNames.join(', ')}) are mastered.` : ' It has no prerequisites.';
  if (m.evidence === 0) {
    return { kind: 'START', conceptId: pick.id, reason: `${pick.name} (${pick.topic}) has not been tried yet.${because}` };
  }
  const kind: RecommendationKind = m.p < 0.4 ? 'REVIEW' : 'PRACTICE';
  return {
    kind, conceptId: pick.id,
    reason: `${pick.name} (${pick.topic}) is the weakest ready concept: estimated mastery ${pct(m.p)} from ${m.evidence} answer${m.evidence === 1 ? '' : 's'}.${because}`,
  };
}
