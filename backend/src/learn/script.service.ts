import { BadRequestException, ConflictException, Inject, Injectable, Logger, NotFoundException, Optional, ServiceUnavailableException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AI_CLIENT, TextWriter } from '../ai/claude.client';
import { PrismaService } from '../common/prisma.service';
import { ASKS_PER_DAY, LearnService } from './learn.service';
import { chaptersOf, Lesson, Level, parseScript, scriptSystem } from './script';

const SENT_CHARS = 40_000;
const KEPT_PER_DOC = 5;
const GIVE_UP_MS = 10 * 60_000; // a lesson still being made after this was lost, for example by a restart

/**
 * A longer lesson from one chapter of the pupil's own document. Writing it takes minutes, so the request only starts it and the
 * phone asks again later. No teacher checks it, which the phone says.
 */
@Injectable()
export class ScriptService {
  private readonly log = new Logger(ScriptService.name);

  constructor(
    private readonly prisma: PrismaService, private readonly learn: LearnService,
    @Optional() @Inject(AI_CLIENT) private readonly ai: TextWriter | null,
  ) {}

  private async document(childId: string, id: string) {
    const s = await this.learn.studying(childId);
    if (!s.child.uploadsEnabled) throw new ConflictException('Ask your parent to allow homework photos and documents.');
    const doc = await this.prisma.learnDoc.findFirst({ where: { id, childId } });
    if (!doc) throw new NotFoundException('That document is not here any more.');
    return { ...s, doc };
  }

  private status(l: { status: string; createdAt: Date }) {
    return l.status === 'MAKING' && Date.now() - l.createdAt.getTime() > GIVE_UP_MS ? 'FAILED' : l.status;
  }

  async chapters(childId: string, docId: string) {
    const { doc } = await this.document(childId, docId);
    const lessons = await this.prisma.learnLesson.findMany({ where: { docId }, orderBy: { createdAt: 'desc' } });
    return {
      chapters: chaptersOf(doc.pages),
      lessons: lessons.map((l) => ({ id: l.id, title: l.title, level: l.level, from: l.fromPage, to: l.toPage, status: this.status(l) })),
    };
  }

  async start(childId: string, docId: string, from: number, to: number, level: Level) {
    const { doc, grade, day } = await this.document(childId, docId);
    if (!this.ai || this.ai.local) throw new ServiceUnavailableException('This server cannot make lessons yet.');
    if (to < from || from > doc.pages.length) throw new BadRequestException('There are no such pages.');
    const last = Math.min(to, doc.pages.length);
    const text = doc.pages.slice(from - 1, last).map((p, i) => `<page number="${from + i}">\n${p.replace(/<\/?page/gi, '')}\n</page>`).join('\n');
    if (!doc.pages.slice(from - 1, last).join('').trim()) throw new BadRequestException('There is no text on those pages.');
    const making = await this.prisma.learnLesson.count({ where: { childId, status: 'MAKING', createdAt: { gt: new Date(Date.now() - GIVE_UP_MS) } } });
    if (making) throw new ConflictException('A lesson is already being made. Wait for it to finish.');
    if ((await this.prisma.learnSet.count({ where: { childId, day, kind: 'ASK' } })) >= ASKS_PER_DAY) throw new ConflictException('You have used all of today\'s questions.');

    // counted now, given back if nothing comes of it
    const counted = await this.prisma.learnSet.create({ data: { childId, day, kind: 'ASK', subject: 'document', topic: 'Lesson', answers: [], notes: [] } });
    const heading = chaptersOf(doc.pages).find((c) => c.from === from && c.to === last)?.title;
    const row = await this.prisma.learnLesson.create({ data: { docId, childId, title: heading ?? `Pages ${from} to ${last}`, fromPage: from, toPage: last, level } });
    const old = await this.prisma.learnLesson.findMany({ where: { docId }, orderBy: { createdAt: 'desc' }, skip: KEPT_PER_DOC, select: { id: true } });
    await this.prisma.learnLesson.deleteMany({ where: { id: { in: old.map((o) => o.id) } } });

    void this.make(this.ai, row.id, counted.id, scriptSystem(grade, level), text.slice(0, SENT_CHARS), from, last, text.length > SENT_CHARS);
    return { id: row.id, status: 'MAKING' };
  }

  private async make(ai: TextWriter, id: string, counted: string, system: string, text: string, from: number, to: number, cut: boolean) {
    try {
      const lesson = parseScript(await ai.write(system, text, 16_000, 240_000), from, to);
      if (lesson) {
        // the document, and the lesson with it, may have been deleted meanwhile
        await this.prisma.learnLesson.updateMany({ where: { id }, data: { status: 'READY', title: lesson.title, lesson: { ...lesson, cut } as unknown as Prisma.InputJsonValue } });
        return;
      }
      await this.prisma.learnLesson.updateMany({ where: { id }, data: { status: 'FAILED' } });
      await this.prisma.learnSet.deleteMany({ where: { id: counted } });
    } catch (e) {
      this.log.error(`lesson ${id} failed: ${(e as Error).message}`);
    }
  }

  /** In the shape the phone's lesson player takes. */
  async read(childId: string, id: string) {
    const l = await this.prisma.learnLesson.findFirst({ where: { id, childId } });
    if (!l) throw new NotFoundException('That lesson is not here any more.');
    await this.document(childId, l.docId);
    const status = this.status(l);
    if (status !== 'READY') return { id, status, title: l.title };
    const lesson = l.lesson as unknown as Lesson & { cut: boolean };
    return { id, status, title: lesson.title, origin: 'NOTES', slides: lesson.scenes, cut: lesson.cut };
  }
}
