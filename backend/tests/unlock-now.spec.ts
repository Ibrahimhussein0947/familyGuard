import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

describe('a parent unlocks the phone', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  const policy = async (f: Awaited<ReturnType<typeof familyWithDevice>>) => (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;

  it('pauses the rules for the chosen time and can lock again', async () => {
    const f = await familyWithDevice(ctx);
    const url = `/v1/children/${f.child.id}/unlock`;
    const before = Date.now();
    await ctx.http().post(url).set(auth(f.parent.token)).send({ minutes: 30 }).expect(200);

    const p = await policy(f);
    expect(Date.parse(p.supportBreakUntil)).toBeGreaterThan(before + 29 * 60_000);
    expect(Date.parse(p.supportBreakUntil)).toBeLessThan(Date.now() + 31 * 60_000);
    expect(p.parentUnlockUntil).toBe(p.supportBreakUntil);

    await ctx.http().delete(url).set(auth(f.parent.token)).expect(200);
    const after = await policy(f);
    expect(after.supportBreakUntil).toBeNull();
    expect(after.parentUnlockUntil).toBeNull();
  });

  it('does not cut short a break from support', async () => {
    const f = await familyWithDevice(ctx);
    const support = new Date(Date.now() + 90 * 60_000);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { supportBreakUntil: support } });
    await ctx.http().post(`/v1/children/${f.child.id}/unlock`).set(auth(f.parent.token)).send({ minutes: 15 }).expect(200);
    expect((await policy(f)).supportBreakUntil).toBe(support.toISOString());
    await ctx.http().delete(`/v1/children/${f.child.id}/unlock`).set(auth(f.parent.token)).expect(200);
    expect((await policy(f)).supportBreakUntil).toBe(support.toISOString());
  });

  it('takes only 15, 30 or 60 minutes, and only from this family', async () => {
    const f = await familyWithDevice(ctx);
    const url = `/v1/children/${f.child.id}/unlock`;
    await ctx.http().post(url).set(auth(f.parent.token)).send({ minutes: 600 }).expect(400);
    const stranger = await registerParent(ctx);
    await ctx.http().post(url).set(auth(stranger.token)).send({ minutes: 15 }).expect(404);
    await ctx.http().post(url).set(f.deviceAuth).send({ minutes: 15 }).expect(401);
  });
});
