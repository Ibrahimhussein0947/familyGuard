import { LEVELS, makePuzzle, Move, Puzzle, verify } from '../src/learn/vault';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

/** The shortest set of switches that opens the vault. */
function solve(p: Puzzle): number[] {
  let best: number[] | null = null;
  for (let set = 0; set < 1 << p.switches.length; set++) {
    const pressed = p.switches.map((_, i) => i).filter((i) => set & (1 << i));
    const lit = [...p.lit];
    for (const s of pressed) for (const lamp of p.switches[s]) lit[lamp] = !lit[lamp];
    if (lit.every(Boolean) && (!best || pressed.length < best.length)) best = pressed;
  }
  return best!;
}
const moves = (presses: number[]): Move[] => presses.map((s, i) => ({ s, t: i * 200 }));

describe('MindVault rules', () => {
  it('makes a puzzle that can be opened in exactly par presses, at every level', () => {
    for (let level = 1; level <= LEVELS; level++) {
      const p = makePuzzle(level, (n) => (level * 7919 + Math.floor(Math.random() * 1000)) % n);
      expect(p.lit.every(Boolean)).toBe(false);
      expect(solve(p)).toHaveLength(p.par);
      expect(verify(p, moves(solve(p)), 60_000)).toEqual({ stars: 3 });
    }
  });

  it('refuses presses a person could not have made', () => {
    const p = makePuzzle(30, (n) => Math.floor(Math.random() * n));
    const right = moves(solve(p));
    expect(verify(p, right.map((m) => ({ ...m, t: 0 })), 60_000)).toEqual({ reason: 'TOO_FAST' });
    expect(verify(p, right.map((m) => ({ ...m, t: m.t + 90_000 })), 1000)).toEqual({ reason: 'BAD_TIME' });
    expect(verify(p, [{ s: 19, t: 0 }], 1000)).toEqual({ reason: 'NO_SUCH_SWITCH' });
    expect(verify(p, right.slice(1), 60_000)).toEqual({ reason: 'NOT_SOLVED' });
    expect(verify(p, [...right, { s: 0, t: 5000 }], 60_000)).toEqual({ reason: 'MOVES_AFTER_OPEN' });
    expect(verify(p, [], 1000)).toEqual({ reason: 'MOVE_COUNT' });
  });
});

describe('MindVault on the server', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('checks the moves itself, pays each star once and keeps the ledger balanced', async () => {
    const f = await familyWithDevice(ctx);
    const home = () => ctx.http().get('/v1/device/vault').set(f.deviceAuth);
    const start = (level: number) => ctx.http().post('/v1/device/vault/runs').set(f.deviceAuth).send({ level });
    const submit = (id: string, m: Move[]) => ctx.http().post(`/v1/device/vault/runs/${id}/submit`).set(f.deviceAuth).send({ moves: m });

    expect((await home().expect(200)).body).toEqual({ level: 1, levels: LEVELS, xp: 0, credits: 0 });
    await start(2).expect(409); // level 1 first

    const wrong = (await start(1).expect(201)).body;
    expect((await submit(wrong.runId, [{ s: 0, t: 0 }, { s: 0, t: 200 }]).expect(200)).body).toMatchObject({ solved: false, xp: 0 });

    const run = (await start(1).expect(201)).body;
    const good = moves(solve(run.puzzle));
    expect((await submit(run.runId, good).expect(200)).body).toMatchObject({ solved: true, stars: 3, newXp: 30, xp: 30, level: 2, credits: 0 });
    await submit(run.runId, good).expect(409);

    const again = (await start(1).expect(201)).body;
    expect((await submit(again.runId, moves(solve(again.puzzle))).expect(200)).body).toMatchObject({ solved: true, newXp: 0, xp: 30 });

    const rows = await ctx.prisma.rewardEntry.findMany({ where: { childId: f.child.id } });
    expect(rows).toHaveLength(6);
    expect(rows.reduce((a, r) => a + r.amount, 0)).toBe(0);

    const other = await familyWithDevice(ctx);
    await ctx.http().post(`/v1/device/vault/runs/${run.runId}/submit`).set(other.deviceAuth).send({ moves: good }).expect(404);

    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ gamesEnabled: false }).expect(200);
    await home().expect(409);
    await start(1).expect(409);
  });
});
