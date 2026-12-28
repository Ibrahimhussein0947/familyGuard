import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const home = async (f: F) => (await ctx.http().get('/v1/device/arena').set(f.deviceAuth).expect(200)).body;
const add = (f: F, code: string) => ctx.http().post('/v1/device/arena/friends').set(f.deviceAuth).send({ code });
const score = (f: F, day: string, correct: number) => ctx.http().post('/v1/device/arena/score').set(f.deviceAuth).send({ day, correct, seconds: 200 });
const list = async (f: F) => (await ctx.http().get(`/v1/children/${f.child.id}/game-friends`).set(auth(f.parent.token)).expect(200)).body;
const approve = (f: F, id: string, by = f) => ctx.http().post(`/v1/children/${f.child.id}/game-friends/${id}/approve`).set(auth(by.parent.token));

describe('the summit race', () => {
  it('shows a friend\'s climb only after a parent on each side approves', async () => {
    const [a, b] = [await familyWithDevice(ctx), await familyWithDevice(ctx)];
    const first = await home(a);
    expect(first.code).toMatch(/^[A-Z2-9]{8}$/);
    const other = await home(b);
    await score(b, other.day, 7).expect(200);
    await add(a, other.code.toLowerCase()).expect(200);
    await add(b, first.code).expect(200); // the same pair again adds nothing
    expect((await home(a)).board).toHaveLength(1);

    const [link] = await list(a);
    await approve(a, link.id).expect(200);
    expect((await home(a)).board).toHaveLength(1); // one side is not enough
    await approve(b, link.id, a).expect(404); // a parent cannot approve for the other family
    await approve(b, link.id).expect(200);
    const board = (await home(a)).board;
    expect(board).toHaveLength(2);
    expect(board[0]).toMatchObject({ me: false, metres: 700 });

    await ctx.http().delete(`/v1/children/${b.child.id}/game-friends/${link.id}`).set(auth(b.parent.token)).expect(200);
    expect((await home(a)).board).toHaveLength(1);
  });

  it('counts the first climb of a day only, and stops when games are off', async () => {
    const f = await familyWithDevice(ctx);
    const { day } = await home(f);
    await score(f, day, 3).expect(200);
    const after = (await score(f, day, 10).expect(200)).body;
    expect(after.playedToday).toBe(true);
    expect(after.board[0].metres).toBe(300);
    await score(f, '2020-01-01', 10).expect(400);
    await add(f, 'ZZZZZZZZ').expect(404);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { gamesEnabled: false } });
    await ctx.http().get('/v1/device/arena').set(f.deviceAuth).expect(409);
  });
});
