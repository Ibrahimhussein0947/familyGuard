/**
 * Turning an examination paper, a question sheet or an answer key into questions. Pure, so it is unit tested.
 * Nothing here decides what is right: an answer found in a paper is only a suggestion until a person or an answer key confirms it.
 */
export type QType = 'MULTIPLE_CHOICE' | 'TRUE_FALSE' | 'SHORT_ANSWER' | 'ESSAY';
export const KINDS = ['STANDARD', 'MATH', 'PROGRAMMING', 'PRACTICAL', 'DIAGRAM'] as const;

export interface Extracted {
  number: string | null;
  text: string;
  type: QType;
  options: string[];
  answer: string | null; // as printed: a letter, true/false, or words
  explanation: string;
  marks: number | null;
  topic: string | null;
  chapter: string | null;
  objective: string | null;
  difficulty: 'EASY' | 'MEDIUM' | 'HARD';
  kind: (typeof KINDS)[number];
  hasFigure: boolean;
}

const FIGURE = /\[figure|\b(diagram|figure|graph|picture|map|chart) (below|above|shown)\b|\bshown (below|above|in the (diagram|figure|graph))\b/i;
const START = /^\s*(?:Q(?:uestion)?\.?\s*)?(\d{1,3})\s*[.)]\s+(\S.*)$/i;
const OPTION = /^\s*\(?([A-Ha-h])[.)]\s*(\S.*)$/;
const ANSWER = /^\s*(?:correct\s+)?(?:answer|ans)\s*[:\-]\s*(.+)$/i;
const EXPLAIN = /^\s*(?:explanation|solution)\s*[:\-]\s*(.*)$/i;
const KEY_HEADING = /^\s*(answer\s*key|answers|marking\s*(guide|scheme))\s*:?\s*$/i;

const blank = (number: string | null, text: string): Extracted => ({
  number, text, type: 'SHORT_ANSWER', options: [], answer: null, explanation: '', marks: null,
  topic: null, chapter: null, objective: null, difficulty: 'MEDIUM', kind: 'STANDARD', hasFigure: false,
});

/** "2 + 2? (3 marks)" keeps its words and gives up its marks. */
function finish(q: Extracted): Extracted {
  const marks = /[([]\s*(\d{1,3})\s*(?:marks?|pts?|points?)\s*[)\]]/i.exec(q.text);
  if (marks) { q.marks = Number(marks[1]); q.text = q.text.replace(marks[0], '').trim(); }
  const isTf = q.options.length === 2 && q.options[0].toLowerCase() === 'true' && q.options[1].toLowerCase() === 'false';
  if (isTf || (!q.options.length && /^\s*true or false\b/i.test(q.text))) { q.type = 'TRUE_FALSE'; q.options = ['True', 'False']; }
  else if (q.options.length >= 2) q.type = 'MULTIPLE_CHOICE';
  else if (/^\s*(explain|discuss|describe|essay|compare|evaluate)\b/i.test(q.text) || (q.marks ?? 0) >= 5) q.type = 'ESSAY';
  if (FIGURE.test(q.text)) q.hasFigure = true;
  return q;
}

/** Questions numbered "1." or "1)", choices "A." to "H.", as printed papers usually are. An answer key at the end is used as suggestions. */
export function parsePaper(document: string): Extracted[] {
  const lines = document.replace(/\r\n?/g, '\n').split('\n');
  const out: Extracted[] = [];
  let q: Extracted | null = null;
  let inExplanation = false;
  const push = () => { if (q) out.push(finish(q)); q = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*\[page [^\]]{1,20}\]\s*$/i.test(line) || !line.trim()) continue;
    if (KEY_HEADING.test(line) && out.length + (q ? 1 : 0) > 0) {
      push();
      const key = parseAnswerKey(lines.slice(i + 1).join('\n'));
      for (const item of out) item.answer ??= key.get(item.number!) ?? null;
      break;
    }
    const start = START.exec(line);
    if (start) { push(); q = blank(start[1], start[2].trim()); inExplanation = false; continue; }
    if (!q) continue;
    const answer = ANSWER.exec(line);
    if (answer) { q.answer = answer[1].trim(); continue; }
    const why = EXPLAIN.exec(line);
    if (why) { q.explanation = why[1].trim(); inExplanation = true; continue; }
    const option = OPTION.exec(line);
    // choices come in order: A first, then B, and so on
    if (option && option[1].toUpperCase().charCodeAt(0) - 65 === q.options.length) {
      // several choices may share a line: "A. 2   B. 3   C. 4"
      const parts = option[2].split(/\s+\(?(?=[B-H][.)]\s)/);
      q.options.push(parts[0].trim(), ...parts.slice(1).map((p) => p.replace(/^[B-H][.)]\s*/, '').trim()));
      continue;
    }
    if (inExplanation) q.explanation += ` ${line.trim()}`;
    else if (q.options.length) q.options[q.options.length - 1] += ` ${line.trim()}`;
    else q.text += `\n${line.trim()}`;
  }
  push();
  return out;
}

/** Question number to answer. Lines such as "1. C", "2 - True", "3) 42 cm", or many letters on one line: "1.C 2.A 3.D". */
export function parseAnswerKey(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const many = [...line.matchAll(/(?<![\w.])(\d{1,3})\s*[.):\-=]?\s*\(?(true|false|[A-H])\)?(?![\w])/gi)];
    if (many.length > 1) { for (const m of many) out.set(m[1], m[2]); continue; }
    const one = /^\s*(?:Q(?:uestion)?\.?\s*)?(\d{1,3})\s*[.):\-=]\s*(\S.*?)\s*$/i.exec(line) ?? /^\s*(\d{1,3})\s+\(?(true|false|[A-H])\)?\s*$/i.exec(line);
    if (one) out.set(one[1], one[2]);
  }
  return out;
}

/** Where a printed answer points: a choice number for choice questions, words for the others, or nothing if it does not fit. */
export function readAnswer(q: { type: string; options: string[] }, answer: string | null): { answerIndex: number | null; answerText: string | null } | null {
  const a = answer?.trim();
  if (!a) return null;
  if (q.type === 'MULTIPLE_CHOICE' || q.type === 'TRUE_FALSE') {
    const letter = /^\(?([A-H])\)?\.?$/i.exec(a)?.[1].toUpperCase();
    let i = letter ? letter.charCodeAt(0) - 65 : q.options.findIndex((o) => o.toLowerCase() === a.toLowerCase());
    if (q.type === 'TRUE_FALSE' && /^(true|false)$/i.test(a)) i = a.toLowerCase() === 'true' ? 0 : 1;
    return i >= 0 && i < q.options.length ? { answerIndex: i, answerText: null } : null;
  }
  return { answerIndex: null, answerText: a.slice(0, 2000) };
}

const HEADERS: Record<string, string> = {
  number: 'number', no: 'number', question: 'question', 'question text': 'question', answer: 'answer', 'correct answer': 'answer',
  explanation: 'explanation', marks: 'marks', topic: 'topic', chapter: 'chapter', objective: 'objective', 'learning objective': 'objective',
  difficulty: 'difficulty', type: 'type', kind: 'kind',
};
for (const l of 'abcdefgh') { HEADERS[l] = l; HEADERS[`option ${l}`] = l; HEADERS[`option_${l}`] = l; HEADERS[`choice ${l}`] = l; }

/** A spreadsheet of questions, known by a "question" column in its first row; null for any other table. */
export function tableQuestions(rows: string[][]): Extracted[] | null {
  const head = rows[0]?.map((h) => HEADERS[h.trim().toLowerCase()] ?? '') ?? [];
  if (!head.includes('question')) return null;
  return rows.slice(1).map((row, i) => {
    const get = (name: string) => (head.includes(name) ? (row[head.indexOf(name)] ?? '').trim() : '');
    const q = blank(get('number') || String(i + 1), get('question'));
    q.options = [...'abcdefgh'].map(get).filter(Boolean);
    q.answer = get('answer') || null;
    q.explanation = get('explanation');
    q.marks = Number.parseInt(get('marks'), 10) || null;
    q.topic = get('topic') || null;
    q.chapter = get('chapter') || null;
    q.objective = get('objective') || null;
    const difficulty = get('difficulty').toUpperCase();
    if (difficulty === 'EASY' || difficulty === 'HARD') q.difficulty = difficulty;
    const kind = get('kind').toUpperCase() as Extracted['kind'];
    if (KINDS.includes(kind)) q.kind = kind;
    finish(q);
    const type = get('type').toUpperCase().replace(/[ -]/g, '_') as QType;
    if (['SHORT_ANSWER', 'ESSAY'].includes(type) && !q.options.length) q.type = type;
    return q;
  }).filter((q) => q.text);
}

/** The model's questions; anything not in the asked shape is dropped, and null means nothing usable came back. */
export function parseExtraction(raw: string | null): Extracted[] | null {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
    if (!Array.isArray(list)) return null;
    const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
    const out = list.filter((x) => str(x?.text, 3000)).map((x) => {
      const q = blank(str(String(x.number ?? ''), 12), str(x.text, 3000)!);
      q.options = Array.isArray(x.options) ? x.options.map((o: unknown) => str(String(o ?? ''), 300)).filter(Boolean).slice(0, 8) : [];
      q.answer = str(x.answer === null || x.answer === undefined ? '' : String(x.answer), 2000);
      q.explanation = str(x.explanation, 2000) ?? '';
      q.marks = Number.isInteger(x.marks) && x.marks > 0 && x.marks <= 100 ? x.marks : null;
      q.topic = str(x.topic, 80);
      q.chapter = str(x.chapter, 80);
      q.objective = str(x.objective, 200);
      if (x.difficulty === 'EASY' || x.difficulty === 'HARD') q.difficulty = x.difficulty;
      if (KINDS.includes(x.kind)) q.kind = x.kind;
      q.hasFigure = x.hasFigure === true;
      finish(q);
      if (x.type === 'ESSAY' && !q.options.length) q.type = 'ESSAY';
      return q;
    });
    return out.length ? out : null;
  } catch { return null; }
}

/** What a reviewer should look at before approving a set of questions. */
export function questionIssues(list: { number: string | null; text: string; type: string; options: string[]; topic: string | null; hasFigure: boolean; answerStatus: string; answerIndex: number | null; answerText: string | null }[]): string[] {
  const out: string[] = [];
  const named = (label: string, items: typeof list) => {
    if (items.length) out.push(`${label}: ${items.slice(0, 15).map((q) => q.number ?? '?').join(', ')}${items.length > 15 ? ` and ${items.length - 15} more` : ''}`);
  };
  const numbers = list.map((q) => Number(q.number)).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b);
  const missing = numbers.length ? Array.from({ length: Math.min(numbers[numbers.length - 1], 500) }, (_, i) => i + 1).filter((n) => !numbers.includes(n)) : [];
  if (missing.length) out.push(`Question numbers not found: ${missing.slice(0, 15).join(', ')}`);
  named('Question number used twice', list.filter((q, i) => q.number && list.findIndex((o) => o.number === q.number) !== i));
  named('Very short text, check it was read fully', list.filter((q) => q.text.length < 10));
  named('Choice question with fewer than two different choices', list.filter((q) => q.type === 'MULTIPLE_CHOICE' && new Set(q.options.map((o) => o.toLowerCase())).size < 2));
  named('Two choices are the same', list.filter((q) => q.options.length > 1 && new Set(q.options.map((o) => o.toLowerCase())).size !== q.options.length));
  named('Needs a picture, so children will not be shown it', list.filter((q) => q.hasFigure));
  named('No topic set', list.filter((q) => !q.topic || q.topic === 'Unclassified'));
  named('Answer not verified', list.filter((q) => q.answerStatus === 'UNVERIFIED'));
  return out;
}
