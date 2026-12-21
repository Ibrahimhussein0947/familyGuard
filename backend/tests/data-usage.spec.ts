import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('mobile data per app', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('keeps the largest figure per day and shows the parent a total, only for their own child', async () => {
    const f = await familyWithDevice(ctx);
    const other = await familyWithDevice(ctx);
    const date = new Date().toISOString().slice(0, 10);
    const send = (entries: object[]) => ctx.http().post('/v1/device/data-usage').set(f.deviceAuth).send({ entries });
    await send([{ date, packageName: 'com.video.app', bytes: 5_000_000_000 }, { date, packageName: 'system.other', bytes: 200 }]).expect(200);
    await send([{ date, packageName: 'com.video.app', bytes: 1000 }]).expect(200); // an older figure never lowers it
    await send([{ date, packageName: 'com.video.app', bytes: -1 }]).expect(400);
    await send([{ date: '2999-01-01', packageName: 'com.video.app', bytes: 1 }]).expect(400);

    const url = `/v1/children/${f.child.id}/data-usage?from=${date}&to=${date}`;
    const body = (await ctx.http().get(url).set(auth(f.parent.token)).expect(200)).body;
    expect(body.totalBytes).toBe(5_000_000_200);
    expect(body.apps[0]).toMatchObject({ packageName: 'com.video.app', bytes: 5_000_000_000 });
    await ctx.http().get(url).set(auth(other.parent.token)).expect(404);
  });
});
