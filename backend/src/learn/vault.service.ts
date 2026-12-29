import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../common/prisma.service';
import { LEVELS, makePuzzle, Move, Puzzle, verify } from './vault';

export const XP_PER_STAR = 10;
/** Reward Credits for each new star. 0 unless the server is set otherwise: nothing can be paid out yet. */
const creditsPerStar = () => Math.max(0, Math.floor(Number(process.env.VAULT_CREDITS_PER_STAR) || 0));

@Injectable()
export class VaultService {
  constructor(private readonly prisma: PrismaService) {}

  private async player(childId: string) {
    const child = await this.prisma.childProfile.findUniqueOrThrow({ where: { id: childId } });
    if (!child.gamesEnabled) throw new ConflictException('Your parent has switched the games off.');
    return child;
  }

  private async highest(childId: string) {
    const top = await this.prisma.vaultRun.aggregate({ where: { childId, status: 'SOLVED' }, _max: { level: true } });
    return top._max.level ?? 0;
  }

  async home(childId: string) {
    await this.player(childId);
    const sum = async (unit: string) =>
      (await this.prisma.rewardEntry.aggregate({ where: { account: `child:${childId}`, unit }, _sum: { amount: true } }))._sum.amount ?? 0;
    return { level: Math.min((await this.highest(childId)) + 1, LEVELS), levels: LEVELS, xp: await sum('XP'), credits: await sum('CREDIT') };
  }

  async start(childId: string, level: number) {
    await this.player(childId);
    if (level > (await this.highest(childId)) + 1) throw new ConflictException('Open the level before this one first.');
    // a new puzzle every time, so an answer cannot be passed from one player to another
    const puzzle = makePuzzle(level, (n) => randomInt(n));
    const run = await this.prisma.vaultRun.create({ data: { childId, level, puzzle: puzzle as object } });
    return { runId: run.id, puzzle };
  }

  async submit(childId: string, runId: string, moves: Move[]) {
    await this.player(childId);
    const run = await this.prisma.vaultRun.findFirst({ where: { id: runId, childId } });
    if (!run) throw new NotFoundException('Not found');
    const result = verify(run.puzzle as unknown as Puzzle, moves, Date.now() - run.startedAt.getTime());
    const stars = 'stars' in result ? result.stars : null;
    // only the first answer to a puzzle counts, even when two arrive together
    const taken = await this.prisma.vaultRun.updateMany({
      where: { id: runId, status: 'OPEN' },
      data: {
        status: stars ? 'SOLVED' : 'REJECTED', stars, reason: 'reason' in result ? result.reason : null,
        moves: moves.map((m) => ({ s: m.s, t: m.t })), finishedAt: new Date(),
      },
    });
    if (!taken.count) throw new ConflictException('This puzzle has already been answered.');
    if (!stars) return { solved: false, stars: 0, newXp: 0, ...(await this.home(childId)) };
    return { solved: true, stars, newXp: await this.award(childId, run.level, stars, runId), ...(await this.home(childId)) };
  }

  /** Each star of each level pays once, so playing a level again only earns the stars not yet won. */
  private async award(childId: string, level: number, stars: number, runId: string) {
    const pay = (unit: string, amount: number) => this.prisma.rewardEntry.createMany({
      skipDuplicates: true,
      data: Array.from({ length: stars }, (_, i) => {
        const entry = { childId, runId, unit, award: `vault:${childId}:${level}:${i + 1}` };
        return [{ ...entry, account: `child:${childId}`, amount }, { ...entry, account: 'vault:issued', amount: -amount }];
      }).flat(),
    });
    const xp = await pay('XP', XP_PER_STAR);
    if (creditsPerStar()) await pay('CREDIT', creditsPerStar());
    return (xp.count / 2) * XP_PER_STAR;
  }
}
