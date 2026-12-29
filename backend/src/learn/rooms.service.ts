import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { AccessService } from '../common/access.service';
import { PrismaService } from '../common/prisma.service';
import { localDate } from '../common/time';
import { nickname } from './arena.service';
import { AVATARS, coinTable, face, Game, makeQuestions, MAX_PLAYERS, PAID_ROOMS_A_DAY, places, points, Question, SECONDS } from './rooms';

const CODE_LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const LOBBY_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

/**
 * Friend challenges. Only children whose parents both approved the friendship can be in a room together. There is no
 * messaging; a player sees a first name, a picture and a score. The server marks every answer and keeps the clock.
 */
@Injectable()
export class RoomsService {
  constructor(private readonly prisma: PrismaService, private readonly access: AccessService) {}

  private async player(childId: string) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    if (!child.gamesEnabled) throw new ConflictException('Your parent has switched the games off.');
    return child;
  }

  private async friends(childId: string) {
    const links = await this.prisma.gameFriend.findMany({ where: { askerOk: true, askedOk: true, OR: [{ askerId: childId }, { askedId: childId }] } });
    return links.map((l) => (l.askerId === childId ? l.askedId : l.askerId));
  }

  private async coins(childId: string, db: Pick<PrismaService, 'rewardEntry'> = this.prisma) {
    return (await db.rewardEntry.aggregate({ where: { account: `child:${childId}`, unit: 'COIN' }, _sum: { amount: true } }))._sum.amount ?? 0;
  }

  async home(childId: string) {
    const child = await this.player(childId);
    const friends = await this.friends(childId);
    const today = localDate(await this.access.familyTimezone(child.familyId));
    const monday = new Date(today.getTime() - ((today.getUTCDay() + 6) % 7) * DAY_MS);
    const racers = await this.prisma.childProfile.findMany({ where: { id: { in: [childId, ...friends] } }, select: { id: true, displayName: true, avatar: true } });
    const won = await this.prisma.rewardEntry.groupBy({
      by: ['childId'], _sum: { amount: true },
      where: { childId: { in: racers.map((r) => r.id) }, unit: 'COIN', amount: { gt: 0 }, award: { startsWith: 'room:' }, account: { startsWith: 'child:' }, createdAt: { gte: monday } },
    });
    const invites = await this.prisma.arenaRoom.findMany({
      where: { hostId: { in: friends }, status: 'LOBBY', createdAt: { gte: new Date(Date.now() - LOBBY_MS) }, players: { none: { childId } } },
      include: { host: { select: { displayName: true } } }, orderBy: { createdAt: 'desc' }, take: 5,
    });
    const past = await this.prisma.arenaPlayer.findMany({
      where: { childId, room: { status: 'DONE' } }, include: { room: { select: { game: true, createdAt: true } } }, orderBy: { joinedAt: 'desc' }, take: 5,
    });
    return {
      coins: await this.coins(childId), avatar: face(child.avatar), friends: friends.length,
      board: racers.map((r) => ({ name: nickname(r.displayName), avatar: face(r.avatar), me: r.id === childId, coins: won.find((w) => w.childId === r.id)?._sum.amount ?? 0 }))
        .sort((a, b) => b.coins - a.coins),
      invites: invites.map((r) => ({ code: r.code, game: r.game, from: nickname(r.host.displayName) })),
      history: past.map((p) => ({ game: p.room.game, day: p.room.createdAt.toISOString().slice(0, 10), place: p.place, points: p.points, coins: p.coins })),
    };
  }

  async create(childId: string, game: Game, level: number) {
    await this.player(childId);
    const code = Array.from({ length: 6 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    const room = await this.prisma.arenaRoom.create({
      data: { code, hostId: childId, game, level, questions: makeQuestions(game, level, (n) => randomInt(n)) as object[], players: { create: { childId } } },
    });
    return this.view(childId, room.id);
  }

  async join(childId: string, code: string) {
    await this.player(childId);
    const room = await this.prisma.arenaRoom.findUnique({ where: { code: code.trim().toUpperCase() }, include: { players: true } });
    // a stranger with the code is told the same as for a wrong code
    const allowed = room && (room.players.some((p) => p.childId === childId) || (await this.friends(childId)).includes(room.hostId));
    if (!room || !allowed) throw new NotFoundException('No room from your friends has that code.');
    if (room.players.some((p) => p.childId === childId)) return this.view(childId, room.id);
    if (room.status !== 'LOBBY' || Date.now() - room.createdAt.getTime() > LOBBY_MS) throw new ConflictException('That game has already started.');
    await this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM arena_rooms WHERE id = ${room.id}::uuid FOR UPDATE`;
      const now = await db.arenaRoom.findUniqueOrThrow({ where: { id: room.id }, include: { players: true } });
      if (now.status !== 'LOBBY') throw new ConflictException('That game has already started.');
      if (now.players.length >= MAX_PLAYERS) throw new ConflictException('That room is full.');
      await db.arenaPlayer.createMany({ data: [{ roomId: room.id, childId }], skipDuplicates: true });
    });
    return this.view(childId, room.id);
  }

  private async room(childId: string, id: string) {
    const room = await this.prisma.arenaRoom.findFirst({
      where: { id, players: { some: { childId } } },
      include: { players: { orderBy: { joinedAt: 'asc' }, include: { child: { select: { displayName: true, avatar: true } } } } },
    });
    if (!room) throw new NotFoundException('Not found');
    return room;
  }

  async start(childId: string, id: string) {
    await this.player(childId);
    const room = await this.room(childId, id);
    if (room.hostId !== childId) throw new ConflictException('Only the one who made the room can start it.');
    if (room.players.length < 2) throw new ConflictException('Wait for a friend to join.');
    await this.prisma.arenaRoom.updateMany({ where: { id, status: 'LOBBY' }, data: { status: 'PLAYING', startedAt: new Date() } });
    return this.view(childId, id);
  }

  async answer(childId: string, id: string, index: number, choice: number) {
    await this.player(childId);
    const room = await this.room(childId, id);
    const questions = room.questions as unknown as Question[];
    const me = room.players.find((p) => p.childId === childId)!;
    if (room.status !== 'PLAYING' || Date.now() - room.startedAt!.getTime() > SECONDS * 1000) throw new ConflictException('This game is over.');
    const q = questions[index];
    if (!q || index !== me.answered) throw new BadRequestException('Not your next question.');
    const right = choice === q.answer;
    const ms = Date.now() - (me.lastAt ?? room.startedAt!).getTime();
    // two taps on one question count once
    const counted = await this.prisma.arenaPlayer.updateMany({
      where: { roomId: id, childId, answered: index },
      data: { answered: index + 1, points: { increment: points(right, ms) }, lastAt: new Date() },
    });
    if (!counted.count) throw new ConflictException('Already answered.');
    return { correct: right, answer: q.options[q.answer], room: await this.view(childId, id) };
  }

  /** Ends a game once everyone has finished or the time is up, and pays the coins once. */
  private async settle(id: string) {
    await this.prisma.$transaction(async (db) => {
      await db.$queryRaw`SELECT id FROM arena_rooms WHERE id = ${id}::uuid FOR UPDATE`;
      const room = await db.arenaRoom.findUniqueOrThrow({ where: { id }, include: { players: true } });
      if (room.status !== 'PLAYING') return;
      const total = (room.questions as unknown[]).length;
      if (Date.now() - room.startedAt!.getTime() <= SECONDS * 1000 && room.players.some((p) => p.answered < total)) return;
      const place = places(room.players.map((p) => p.points));
      const contest = room.players.filter((p) => p.answered > 0).length >= 2;
      const table = coinTable();
      const since = new Date(Date.now() - DAY_MS);
      for (const [i, p] of room.players.entries()) {
        const paid = await db.arenaPlayer.count({ where: { childId: p.childId, coins: { gt: 0 }, joinedAt: { gte: since } } });
        const coins = contest && p.answered > 0 && paid < PAID_ROOMS_A_DAY ? table[Math.min(place[i], 4) - 1] : 0;
        await db.arenaPlayer.update({ where: { roomId_childId: { roomId: id, childId: p.childId } }, data: { place: place[i], coins } });
        if (!coins) continue;
        const entry = { childId: p.childId, runId: id, unit: 'COIN', award: `room:${id}:${p.childId}` };
        await db.rewardEntry.createMany({ skipDuplicates: true, data: [{ ...entry, account: `child:${p.childId}`, amount: coins }, { ...entry, account: 'arena:issued', amount: -coins }] });
      }
      await db.arenaRoom.update({ where: { id }, data: { status: 'DONE' } });
    });
  }

  async view(childId: string, id: string) {
    let room = await this.room(childId, id);
    if (room.status === 'PLAYING') {
      await this.settle(id);
      room = await this.room(childId, id);
    }
    const questions = room.questions as unknown as Question[];
    const me = room.players.find((p) => p.childId === childId)!;
    const q = room.status === 'PLAYING' ? questions[me.answered] : undefined;
    return {
      id: room.id, code: room.code, game: room.game, status: room.status, host: room.hostId === childId,
      secondsLeft: room.startedAt ? Math.max(0, SECONDS - Math.floor((Date.now() - room.startedAt.getTime()) / 1000)) : SECONDS,
      players: room.players.map((p) => ({
        name: nickname(p.child.displayName), avatar: face(p.child.avatar), me: p.childId === childId,
        answered: p.answered, points: p.points, place: p.place, coins: p.coins,
      })),
      // the right answer never leaves the server before the child has chosen
      question: q ? { index: me.answered, of: questions.length, ask: q.ask, options: q.options } : null,
    };
  }

  async shop(childId: string) {
    const child = await this.player(childId);
    const bought = await this.prisma.rewardEntry.findMany({ where: { account: `child:${childId}`, award: { startsWith: `buy:${childId}:` } } });
    const worn = AVATARS.find((a) => a.id === child.avatar)?.id ?? AVATARS[0].id;
    return {
      coins: await this.coins(childId),
      avatars: AVATARS.map((a) => ({ ...a, owned: a.price === 0 || bought.some((b) => b.award.endsWith(`:${a.id}`)), worn: a.id === worn })),
    };
  }

  /** Wears a picture, buying it with coins first if it is not yet the child's. */
  async wear(childId: string, avatarId: string) {
    await this.player(childId);
    const avatar = AVATARS.find((a) => a.id === avatarId);
    if (!avatar) throw new NotFoundException('No such picture.');
    await this.prisma.$transaction(async (db) => {
      // one purchase at a time, so the same coins cannot be spent twice
      await db.$queryRaw`SELECT id FROM child_profiles WHERE id = ${childId}::uuid FOR UPDATE`;
      const award = `buy:${childId}:${avatar.id}`;
      if (avatar.price > 0 && !(await db.rewardEntry.findFirst({ where: { award } }))) {
        if ((await this.coins(childId, db)) < avatar.price) throw new ConflictException('You need more coins for this one.');
        const entry = { childId, runId: childId, unit: 'COIN', award };
        await db.rewardEntry.createMany({ data: [{ ...entry, account: `child:${childId}`, amount: -avatar.price }, { ...entry, account: 'arena:shop', amount: avatar.price }] });
      }
      await db.childProfile.update({ where: { id: childId }, data: { avatar: avatar.id } });
    });
    return this.shop(childId);
  }
}
