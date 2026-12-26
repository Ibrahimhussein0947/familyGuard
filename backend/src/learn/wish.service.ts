import { BadRequestException, ConflictException, Inject, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AI_CLIENT, TextWriter } from '../ai/claude.client';
import { PrismaService } from '../common/prisma.service';
import { AcademicService } from './academic.service';
import { LearnService } from './learn.service';
import { SUBJECTS } from './lessons';
import { topicLevels } from './mastery';
import { fulfilment, parsePath, planSystem, simplePath, Step, Topic, UNSAFE } from './wish';

const DAY = 86_400_000;
export const WISHES_PER_DAY = 5;

/** The child's own wish. They are told on screen that their parent can read it. */
@Injectable()
export class WishService {
  constructor(
    private readonly prisma: PrismaService, private readonly learn: LearnService, private readonly academic: AcademicService,
    @Optional() @Inject(AI_CLIENT) private readonly ai: TextWriter | null,
  ) {}

  private async known(childId: string, day: Date) {
    return topicLevels(await this.academic.history(childId, new Date(day.getTime() - 89 * DAY)));
  }

  /** The wish with its progress worked out from results, or null when there is none. Also what parents see. */
  async progress(childId: string, day: Date) {
    const wish = await this.prisma.learnWish.findUnique({ where: { childId } });
    if (!wish) return null;
    const path = fulfilment(wish.steps as unknown as Step[], await this.known(childId, day));
    return { wish: wish.wish, byAi: wish.byAi, since: wish.createdAt, ...path };
  }

  async get(childId: string) {
    const { day } = await this.learn.studying(childId);
    return { wish: await this.progress(childId, day) };
  }

  async set(childId: string, text: string) {
    const { grade, day } = await this.learn.studying(childId);
    const wish = text.trim();
    if (wish.length < 3) throw new BadRequestException('Write your wish in a few words.');
    const topics = (await this.learn.catalogue()).get(grade);
    const available: Topic[] = SUBJECTS.flatMap((subject) => (topics?.[subject] ?? []).map((topic) => ({ subject, topic })));
    if (!available.length) throw new ConflictException('There are no topics for your class yet, so a path cannot be made.');
    // AI planning shares the day's limit with the tutor
    const used = await this.prisma.learnSet.count({ where: { childId, day, kind: 'WISH' } });
    if (used >= WISHES_PER_DAY) throw new ConflictException('You have changed your wish enough for today. Try again tomorrow.');
    const raw = this.ai ? await this.ai.write(planSystem(grade), `<wish>\n${wish.replace(/<\/?wish>/gi, '')}\n</wish>\n\nTopics:\n${available.map((t) => `${t.subject}|${t.topic}`).join('\n')}`, 1500) : null;
    if (raw?.trim().startsWith(UNSAFE)) {
      return { wish: null, message: 'It sounds like something may be wrong. Please talk to a parent or another trusted adult now. The SOS button alerts your family.' };
    }
    // a local model's sentences are only trustworthy in English, so it chooses the topics and says nothing
    const planned = parsePath(raw, available)?.map((s) => (this.ai?.local ? { ...s, why: '' } : s));
    const steps = planned ?? simplePath(wish, available, await this.known(childId, day));
    const data = { wish, steps: steps as unknown as Prisma.InputJsonValue, byAi: !!planned, createdAt: new Date() };
    await this.prisma.learnWish.upsert({ where: { childId }, create: { childId, ...data }, update: data });
    await this.prisma.learnSet.create({ data: { childId, day, kind: 'WISH', subject: 'wish', topic: 'Wish', answers: [], notes: [] } });
    return { wish: await this.progress(childId, day) };
  }
}
