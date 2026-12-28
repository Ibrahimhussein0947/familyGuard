import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('Brain Garden controls', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('lets a parent set the minutes or switch the games off, and tells the phone', async () => {
    const f = await familyWithDevice(ctx);
    const url = `/v1/children/${f.child.id}/extras`;
    const policy = async () => (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(await policy()).toMatchObject({ gamesEnabled: true, gamesMinutes: 15 });
    await ctx.http().put(url).set(auth(f.parent.token)).send({ gamesMinutes: 7 }).expect(400);
    await ctx.http().put(url).set(auth(f.parent.token)).send({ gamesMinutes: 30, gamesEnabled: false }).expect(200);
    expect(await policy()).toMatchObject({ gamesEnabled: false, gamesMinutes: 30 });
  });
});
