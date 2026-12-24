import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { SHAREABLE } from './dataset.dto';
import { mediaFile } from './dataset.service';
import { LearnService } from './learn.service';

const MAX_TEXT = 60_000;
/** Examination papers have their own screen; keys and marking guides would give answers away. */
const HIDDEN = ['ANSWER_KEY', 'MARKING_GUIDE', 'QA_COLLECTION'];

/** The class library: what staff published for a child's class, by category. */
@Injectable()
export class ShelfService {
  constructor(private readonly prisma: PrismaService, private readonly learn: LearnService) {}

  private visible(grade: number) {
    return { grade, status: 'PUBLISHED', rights: { in: [...SHAREABLE] }, category: { notIn: HIDDEN }, NOT: { category: { startsWith: 'EXAM_' } } };
  }

  async shelf(childId: string) {
    const { grade } = await this.learn.studying(childId);
    const [items, folders, viewed] = await Promise.all([
      this.prisma.eduResource.findMany({ where: this.visible(grade), orderBy: [{ position: 'asc' }, { title: 'asc' }], take: 5000, select: { id: true, groupId: true, folderId: true, title: true, category: true, subject: true, topic: true } }),
      this.prisma.classFolder.findMany({ where: { grade }, orderBy: [{ position: 'asc' }, { name: 'asc' }] }),
      this.prisma.learnViewed.findMany({ where: { childId }, select: { groupId: true } }),
    ]);
    const seen = new Set(viewed.map((v) => v.groupId));
    const card = (i: (typeof items)[number]) => ({ id: i.id, title: i.title, category: i.category, subject: i.subject, topic: i.topic, studied: seen.has(i.groupId) });
    const known = new Set(folders.map((f) => f.id));
    const out = folders.map((f) => ({ name: f.name, about: f.about, items: items.filter((i) => i.folderId === f.id).map(card) }));
    out.push({ name: 'More material', about: null, items: items.filter((i) => !i.folderId || !known.has(i.folderId)).map(card) });
    return { grade, folders: out.filter((f) => f.items.length) };
  }

  private async one(childId: string, id: string) {
    const { grade } = await this.learn.studying(childId);
    const r = await this.prisma.eduResource.findFirst({ where: { ...this.visible(grade), id } });
    if (!r) throw new NotFoundException('That lesson is not available.');
    return r;
  }

  async item(childId: string, id: string) {
    const r = await this.one(childId, id);
    const text = r.pages.join('\n\n');
    return { id: r.id, title: r.title, category: r.category, mime: r.mime, media: !!r.mediaPath, text: text.slice(0, MAX_TEXT), cut: text.length > MAX_TEXT, source: r.publisher };
  }

  async media(childId: string, id: string) {
    const r = await this.one(childId, id);
    if (!r.mediaPath) throw new NotFoundException('There is nothing to play.');
    return { path: mediaFile(r.mediaPath), mime: r.mime };
  }

  async studied(childId: string, id: string) {
    const r = await this.one(childId, id);
    await this.prisma.learnViewed.upsert({ where: { childId_groupId: { childId, groupId: r.groupId } }, create: { childId, groupId: r.groupId }, update: {} });
    return { studied: true };
  }
}
