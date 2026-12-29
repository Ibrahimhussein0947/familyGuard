import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { localDate } from '../common/time';
import { NotificationsService } from '../notifications/notifications.service';

export const MAX_FRIENDS = 20;
export const QUESTIONS = 10;
const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // nothing that looks like something else

/** A right answer is worth 100 metres; finishing quickly adds up to 10 more for each. */
export const climbed = (correct: number, seconds: number) => correct * (100 + Math.floor(Math.max(0, 120 - seconds) / 12));

/** Friends know each other by a first name only. */
export const nickname = (name: string) => name.trim().split(/\s+/)[0].slice(0, 20);

const monday = (day: Date) => new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * 86_400_000);

/**
 * The Summit Race: once a day each child answers the same questions as their friends and climbs a mountain with the answers.
 * Two children are friends only after a parent on each side approves. There is no messaging, and only a first name and a height
 * are ever shown.
 */
@Injectable()
export class ArenaService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService, private readonly notifications: NotificationsService) {}

  private async player(childId: string) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    if (!child.gamesEnabled) throw new ConflictException('Your parent has switched the games off.');
    return { child, day: localDate(await this.access.familyTimezone(child.familyId)) };
  }

  private async code(child: { id: string; gameCode: string | null }) {
    if (child.gameCode) return child.gameCode;
    const code = Array.from({ length: 8 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    // two first visits at once must end up with one code
    await this.prisma.childProfile.updateMany({ where: { id: child.id, gameCode: null }, data: { gameCode: code } });
    return (await this.prisma.childProfile.findUniqueOrThrow({ where: { id: child.id } })).gameCode!;
  }

  private links(childId: string) {
    return this.prisma.gameFriend.findMany({
      where: { OR: [{ askerId: childId }, { askedId: childId }] }, orderBy: { createdAt: 'asc' },
      include: { asker: { select: { id: true, displayName: true } }, asked: { select: { id: true, displayName: true } } },
    });
  }

  async home(childId: string) {
    const { child, day } = await this.player(childId);
    const links = await this.links(childId);
    const friends = links.map((l) => {
      const mine = l.askerId === childId;
      const accepted = l.askerOk && l.askedOk;
      return { id: l.id, name: nickname((mine ? l.asked : l.asker).displayName), accepted, waitingForMyParent: !(mine ? l.askerOk : l.askedOk) };
    });
    const racers = [{ id: childId, displayName: child.displayName }, ...links.filter((l) => l.askerOk && l.askedOk).map((l) => (l.askerId === childId ? l.asked : l.asker))];
    const scores = await this.prisma.gameScore.findMany({ where: { childId: { in: racers.map((r) => r.id) }, day: { gte: monday(day), lte: day } } });
    const board = racers
      .map((r) => ({ name: nickname(r.displayName), me: r.id === childId, metres: scores.filter((s) => s.childId === r.id).reduce((a, s) => a + s.metres, 0) }))
      .sort((a, b) => b.metres - a.metres);
    return {
      code: await this.code(child), day: day.toISOString().slice(0, 10), questions: QUESTIONS,
      playedToday: scores.some((s) => s.childId === childId && s.day.getTime() === day.getTime()),
      friends, board,
    };
  }

  /** The first result of a day counts. */
  async score(childId: string, day: string, correct: number, seconds: number) {
    const { day: today } = await this.player(childId);
    const played = new Date(`${day}T00:00:00Z`);
    // a result finished offline may arrive a day late
    const age = (today.getTime() - played.getTime()) / 86_400_000;
    if (!(age >= 0 && age <= 1)) throw new BadRequestException('That climb is too old to count.');
    await this.prisma.gameScore.createMany({ data: [{ childId, day: played, metres: climbed(correct, seconds) }], skipDuplicates: true });
    return this.home(childId);
  }

  async add(childId: string, code: string) {
    const { child } = await this.player(childId);
    const other = await this.prisma.childProfile.findUnique({ where: { gameCode: code.trim().toUpperCase() } });
    if (!other || other.id === childId) throw new NotFoundException('No player has that code. Check it with your friend.');
    const existing = await this.prisma.gameFriend.findFirst({ where: { OR: [{ askerId: childId, askedId: other.id }, { askerId: other.id, askedId: childId }] } });
    if (existing) return this.home(childId);
    const count = await this.prisma.gameFriend.count({ where: { OR: [{ askerId: childId }, { askedId: childId }] } });
    if (count >= MAX_FRIENDS) throw new ConflictException('Your friend list is full.');
    await this.prisma.gameFriend.createMany({ data: [{ askerId: childId, askedId: other.id }], skipDuplicates: true });
    for (const [mine, theirs] of [[child, other], [other, child]]) {
      await this.notifications.notifyGuardians(mine.familyId, 'SYSTEM', 'Game friend request',
        `${nickname(mine.displayName)} and ${nickname(theirs.displayName)} want to race each other in Brain Garden. Open Family extras to decide.`, { kind: 'GAME_FRIEND' });
    }
    return this.home(childId);
  }

  private async link(childId: string, id: string) {
    const link = await this.prisma.gameFriend.findFirst({ where: { id, OR: [{ askerId: childId }, { askedId: childId }] } });
    if (!link) throw new NotFoundException('Not found');
    return link;
  }

  async remove(childId: string, id: string) {
    await this.link(childId, id);
    await this.prisma.gameFriend.deleteMany({ where: { id } });
    return { removed: true };
  }

  // ── parents ──

  async parentList(userId: string, childId: string) {
    await this.access.child(userId, childId);
    return (await this.links(childId)).map((l) => {
      const mine = l.askerId === childId;
      return { id: l.id, name: nickname((mine ? l.asked : l.asker).displayName), approved: mine ? l.askerOk : l.askedOk, otherApproved: mine ? l.askedOk : l.askerOk };
    });
  }

  async approve(userId: string, childId: string, id: string) {
    await this.access.child(userId, childId);
    const link = await this.link(childId, id);
    await this.prisma.gameFriend.update({ where: { id }, data: link.askerId === childId ? { askerOk: true } : { askedOk: true } });
    return this.parentList(userId, childId);
  }

  async parentRemove(userId: string, childId: string, id: string) {
    await this.access.child(userId, childId);
    await this.remove(childId, id);
    return this.parentList(userId, childId);
  }
}
