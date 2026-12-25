import { ServiceUnavailableException } from '@nestjs/common';
import { PRACTICE_QUESTIONS, Question, Subject, SUBJECT_NAMES, TOPICS } from './lessons';

/** What the AI is told, and the check on what it sends back. Only the class, subject, topic, language and the typed question ever leave. */
export const LANGUAGES = { en: 'English', am: 'Amharic', om: 'Afaan Oromo' } as const;
export type Lang = keyof typeof LANGUAGES;

export const rules = (grade: number, subject: Subject, lang: Lang) =>
  `You are a patient tutor for a grade ${grade} school pupil in Ethiopia studying ${SUBJECT_NAMES[subject]}. ` +
  (TOPICS[grade] ? `The class topics are: ${TOPICS[grade][subject].join(', ')}. ` : '') +
  `Write in ${LANGUAGES[lang]}, with short sentences a child understands. ` +
  `Only help with school learning. Never ask for or repeat names, phone numbers, addresses or other personal details. ` +
  `If the message is not about school work, say kindly that you can only help with lessons. ` +
  `If it suggests the child is unsafe, hurt, frightened or thinking of self-harm, do not teach: tell them kindly to speak to a parent or another trusted adult now, ` +
  `and that the SOS button in the FamilyGuard app alerts their family.`;

export const LEVELS = {
  VERY_SIMPLE: 'Explain very simply, as to a much younger child: everyday words and one small idea at a time.',
  BEGINNER: 'Explain for someone meeting this for the first time, and say what each new word means.',
  INTERMEDIATE: 'Explain at the normal level of the class.',
  ADVANCED: 'The pupil wants more depth: give the reason behind the rule and a harder example.',
} as const;
export type Level = keyof typeof LEVELS;

export const STYLES = {
  EXAMPLE: 'Teach mainly through worked examples.',
  DIAGRAM: 'Include a small diagram drawn with plain keyboard characters, at most 28 characters wide, and explain it.',
  REAL_LIFE: 'Explain using a situation from daily life in Ethiopia.',
} as const;
export type Style = keyof typeof STYLES;

export interface Turn { question: string; answer: string }

/** A local model writes nonsense in Amharic and Afaan Oromo, so it is not asked to. */
export function mustBeEnglish(ai: { local?: boolean }, language: Lang) {
  if (ai.local && language !== 'en') throw new ServiceUnavailableException('The tutor can only answer in English for now. Choose English.');
}

export const askSystem = (grade: number, subject: Subject, lang: Lang, level: Level = 'INTERMEDIATE', style?: Style, hard: string[] = [], mistakes: string[] = []) =>
  `${rules(grade, subject, lang)} Teach the child to work it out: explain the idea, show one similar worked example, then end with one short question ` +
  `that checks they understood. When the child replies to your question, say what was right, gently explain any misunderstanding, ` +
  `then give one more exercise, or say clearly that they have understood it. ` +
  `Do not simply hand over the final answer to homework. ${LEVELS[level]} ${style ? `${STYLES[style]} ` : ''}` +
  (hard.length ? `In practice the pupil has found these topics hard: ${hard.join(', ')}. ` : '') +
  (mistakes.length ? `The pupil keeps making these mistakes, so watch for them and help kindly, without naming them as faults: ${mistakes.join('; ')}. ` : '') +
  `Plain text, no markdown, at most 150 words.`;

/** The earlier turns come from the phone, which keeps them only while the lesson is open. */
export const askMessage = (question: string, history: Turn[]) =>
  history.length
    ? `Earlier in this lesson:\n${history.map((t) => `Pupil: ${t.question}\nTutor: ${t.answer}`).join('\n')}\n\nThe pupil now says: ${question}`
    : question;

export const practiceSystem = (grade: number, subject: Subject, lang: Lang) =>
  `${rules(grade, subject, lang)} Reply with JSON only: an array of ${PRACTICE_QUESTIONS} objects ` +
  `{"text": question, "options": [4 different strings], "answer": index 0-3 of the only correct option, "why": one short explanation}. Check every answer before replying.`;

/** The model's questions, or null if anything about them is not exactly as asked (the built-in bank is used instead). */
export function parseQuestions(raw: string | null): Question[] | null {
  if (!raw) return null;
  try {
    const list = JSON.parse(raw.slice(raw.indexOf('['), raw.lastIndexOf(']') + 1));
    const text = (v: unknown) => typeof v === 'string' && v.trim().length > 0 && v.length <= 300;
    if (!Array.isArray(list) || list.length !== PRACTICE_QUESTIONS) return null;
    const ok = list.every((q) => text(q?.text) && text(q.why) && Array.isArray(q.options) && q.options.length === 4 && q.options.every(text) &&
      new Set(q.options).size === 4 && Number.isInteger(q.answer) && q.answer >= 0 && q.answer <= 3);
    return ok ? list.map((q) => ({ text: q.text, options: q.options, answer: q.answer, why: q.why })) : null;
  } catch { return null; }
}
