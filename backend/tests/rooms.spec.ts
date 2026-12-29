import { AVATARS, coinTable, GAMES, makeQuestions, OPTIONS, places, points, QUESTIONS } from '../src/learn/rooms';
import { createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('challenge room rules', () => {
  it('makes four different choices with one right answer', () => {
    for (const game of GAMES) for (let level = 1; level <= 3; level++) for (let i = 0; i < 50; i++) {
      const qs = makeQuestions(game, level, (n) => Math.floor(Math.random() * n));
      expect(qs).toHaveLength(QUESTIONS);
      for (const q of qs) {
        expect(new Set(q.options).size).toBe(OPTIONS);
        expect(q.options[q.answer]).toBeDefined();
      }
    }
  });

  it('scores speed, shares places and reads the coin setting', () => {
    expect([points(false, 1000), points(true, 100), points(true, 1000), points(true, 60_000)]).toEqual([0, 100, 145, 100]);
    expect(places([300, 500, 300, 100])).toEqual([2, 1, 2, 4]);
    expect(coinTable('5,4,3,2')).toEqual([5, 4, 3, 2]);
    expect(coinTable('lots')).toEqual([100, 50, 25, 10]);
  });
});

describe('challenge rooms on the server', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('lets only approved friends play, pays once by place, and spends coins once', async () => {
    const [a, b, stranger] = [await familyWithDevice(ctx), await familyWithDevice(ctx), await familyWithDevice(ctx)];
    await ctx.prisma.gameFriend.create({ data: { askerId: a.child.id, askedId: b.child.id, askerOk: true, askedOk: true } });
    const get = (d: typeof a, path = '') => ctx.http().get(`/v1/device/rooms${path}`).set(d.deviceAuth);
    const post = (d: typeof a, path: string, body: object = {}) => ctx.http().post(`/v1/device/rooms${path}`).set(d.deviceAuth).send(body);

    const room = (await post(a, '', { game: 'math', level: 1 }).expect(201)).body;
    expect(room).toMatchObject({ status: 'LOBBY', host: true, question: null });
    await post(a, `/${room.id}/start`).expect(409); // nobody to play with
    await post(stranger, '/join', { code: room.code }).expect(404);
    await get(stranger, `/${room.id}`).expect(404);
    expect((await get(b).expect(200)).body.invites).toEqual([expect.objectContaining({ code: room.code })]);
    await post(b, '/join', { code: room.code.toLowerCase() }).expect(200);
    await post(b, `/${room.id}/start`).expect(409); // only the host
    const started = (await post(a, `/${room.id}/start`).expect(200)).body;
    expect(started.question).toMatchObject({ index: 0, of: QUESTIONS });
    expect(started.question.answer).toBeUndefined();

    const stored = (await ctx.prisma.arenaRoom.findUniqueOrThrow({ where: { id: room.id } })).questions as { answer: number }[];
    for (let i = 0; i < QUESTIONS; i++) {
      await post(a, `/${room.id}/answers`, { index: i, choice: stored[i].answer }).expect(200);
      await post(b, `/${room.id}/answers`, { index: i, choice: (stored[i].answer + 1) % OPTIONS }).expect(200);
    }
    await post(a, `/${room.id}/answers`, { index: 0, choice: 0 }).expect(409);

    const done = (await get(b, `/${room.id}`).expect(200)).body;
    expect(done.status).toBe('DONE');
    expect(done.players.map((p: { place: number; coins: number }) => [p.place, p.coins])).toEqual([[1, 100], [2, 50]]);
    await get(a, `/${room.id}`).expect(200);
    expect((await get(a).expect(200)).body.coins).toBe(100);

    await post(a, '/shop', { avatar: 'owl' }).expect(409); // 150 coins
    const shop = (await post(a, '/shop', { avatar: 'lion' }).expect(200)).body;
    expect(shop.coins).toBe(0);
    await post(a, '/shop', { avatar: 'fox' }).expect(200);
    expect((await post(a, '/shop', { avatar: 'lion' }).expect(200)).body.coins).toBe(0); // already bought
    expect(AVATARS.find((x) => x.id === 'lion')!.price).toBe(100);

    const rows = await ctx.prisma.rewardEntry.findMany({ where: { childId: { in: [a.child.id, b.child.id] }, unit: 'COIN' } });
    expect(rows.reduce((s, r) => s + r.amount, 0)).toBe(0);
  });
});
