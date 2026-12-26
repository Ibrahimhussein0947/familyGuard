import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('new apps need a parent\'s OK', () => {
  it('the switch and the allowed apps reach the phone, and a held app is listed until then', async () => {
    const f = await familyWithDevice(ctx);
    const h = auth(f.parent.token);
    const child = `/v1/children/${f.child.id}`;
    const policy = async () => (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;

    expect((await policy()).approveNewApps).toBe(false);
    await ctx.http().put(`${child}/extras`).set(h).send({ approveNewApps: true }).expect(200);
    await ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [{ packageName: 'com.new.game', label: 'Game', held: true }] }).expect(200);
    expect((await ctx.http().get(`${child}/apps`).set(h).expect(200)).body[0].held).toBe(true);

    await ctx.http().post(`${child}/apps/allow`).set(h).send({ packageName: 'com.new.game' }).expect(200);
    const after = await policy();
    expect(after.approveNewApps).toBe(true);
    expect(after.approvedApps).toEqual(['com.new.game']);
    expect(after.blockedApps).toEqual([]);

    await ctx.http().post(`${child}/apps/block`).set(h).send({ packageName: 'com.new.game' }).expect(200);
    const blocked = await policy();
    expect(blocked.approvedApps).toEqual([]);
    expect(blocked.blockedApps.map((b: { packageName: string }) => b.packageName)).toEqual(['com.new.game']);
  });
});
