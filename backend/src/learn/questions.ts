import { BadRequestException } from '@nestjs/common';
import { QuestionDto } from './library.dto';

/** Each type of question keeps its answer differently; this refuses one that could not be marked. */
export function checkQuestion(q: QuestionDto) {
  const bad = (m: string) => { throw new BadRequestException(m); };
  const options = q.options.map((o) => o.trim()).filter(Boolean);
  const distinct = new Set(options.map((o) => o.toLowerCase())).size === options.length;
  const base = { options: [] as string[], answerIndex: null as number | null, answerText: null as string | null };
  if (q.type === 'MULTIPLE_CHOICE') {
    if (options.length < 2 || !distinct) bad('Give at least two different choices.');
    if (q.answerIndex === undefined || q.answerIndex >= options.length) bad('Say which choice is right.');
    return { ...base, options, answerIndex: q.answerIndex! };
  }
  if (q.type === 'TRUE_FALSE') {
    if (q.answerIndex !== 0 && q.answerIndex !== 1) bad('Say whether the statement is true or false.');
    return { ...base, options: ['True', 'False'], answerIndex: q.answerIndex! };
  }
  if (q.type === 'MATCHING') {
    if (options.length < 2 || !distinct || !options.every((o) => /^[^=]+=[^=]+$/.test(o))) bad('Give at least two pairs, each written as left = right.');
    return { ...base, options };
  }
  if (!q.answerText?.trim()) bad(q.type === 'ESSAY' ? 'Write what a good essay must contain.' : 'Write the right answer.');
  return { ...base, answerText: q.answerText!.trim() };
}
