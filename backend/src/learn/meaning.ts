import { Inject, Injectable, Optional } from '@nestjs/common';
import { EMBEDDER, Embedder } from '../ai/embedder';
import { PrismaService } from '../common/prisma.service';

/** Below this likeness a passage is about something else. Measured with nomic-embed-text. */
export const CLOSE_ENOUGH = 0.6;
const BATCH = 16;
// a few new passages are read while the pupil waits; a whole book is read in the background
const WHILE_WAITING = 32;

export function likeness(a: number[], b: number[]) {
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

/** Finds approved passages that mean what the pupil asked, even in other words. */
@Injectable()
export class MeaningSearch {
  private readonly running = new Map<string, Promise<void>>();

  constructor(private readonly prisma: PrismaService, @Optional() @Inject(EMBEDDER) private readonly embedder: Embedder | null) {}

  /** The closest approved passages, closest first; empty when this is switched off or the model cannot be reached. */
  async find(grade: number, subject: string, question: string, most = 3) {
    if (!this.embedder) return [];
    const rows = await this.approved(grade, subject);
    if (!rows.length) return [];
    const missing = rows.filter((r) => r.vector?.key !== this.key(r.textHash));
    if (missing.length) {
      const reading = this.index(grade, subject);
      if (missing.length <= WHILE_WAITING) await reading;
    }
    const [asked] = (await this.embedder.embed([question], 'query')) ?? [];
    if (!asked) return [];
    const now = missing.length && missing.length <= WHILE_WAITING ? await this.approved(grade, subject) : rows;
    return now
      .filter((r) => r.vector?.key === this.key(r.textHash))
      .map((r) => ({ r, score: likeness(asked, r.vector!.vector) }))
      .filter((x) => x.score >= CLOSE_ENOUGH).sort((a, b) => b.score - a.score).slice(0, most)
      .map(({ r: { id, topic, source, chapter, page, text } }) => ({ id, topic, source, chapter, page, text }));
  }

  /** Reads every approved passage not read yet. One run at a time for a class and subject. */
  index(grade: number, subject: string): Promise<void> {
    if (!this.embedder) return Promise.resolve();
    const at = `${grade}:${subject}`;
    let run = this.running.get(at);
    if (!run) {
      run = this.read(grade, subject).catch(() => undefined).finally(() => this.running.delete(at));
      this.running.set(at, run);
    }
    return run;
  }

  private async read(grade: number, subject: string) {
    const missing = (await this.approved(grade, subject)).filter((r) => r.vector?.key !== this.key(r.textHash));
    for (let i = 0; i < missing.length; i += BATCH) {
      const part = missing.slice(i, i + BATCH);
      const vectors = await this.embedder!.embed(part.map((p) => `${p.topic}\n${p.text}`), 'document');
      if (!vectors) return; // tried again at the next question
      for (const [n, p] of part.entries()) {
        const data = { key: this.key(p.textHash), vector: vectors[n] };
        await this.prisma.passageVector.upsert({ where: { passageId: p.id }, create: { passageId: p.id, ...data }, update: data });
      }
    }
  }

  private approved(grade: number, subject: string) {
    return this.prisma.learningPassage.findMany({
      where: { grade, subject, status: 'APPROVED' }, orderBy: { createdAt: 'desc' }, take: 5000,
      select: { id: true, topic: true, source: true, chapter: true, page: true, text: true, textHash: true, vector: { select: { key: true, vector: true } } },
    });
  }

  /** A changed text, or another model, means it has to be read again. */
  private key(textHash: string) { return `${this.embedder!.model}:${textHash}`.slice(0, 160); }
}
