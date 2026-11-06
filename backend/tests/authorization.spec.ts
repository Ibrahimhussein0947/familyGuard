import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('authorization (family isolation and realms)', () => {
  it("a parent from another family cannot see, change or command someone else's child", async () => {
    const a = await familyWithDevice(ctx);
    const other = await registerParent(ctx, 'Other');
    const cid = a.child.id;
    const h = auth(other.token);

    await ctx.http().get(`/v1/children/${cid}`).set(h).expect(404);
    await ctx.http().get(`/v1/children/${cid}/devices`).set(h).expect(404);
    await ctx.http().get(`/v1/children/${cid}/policy`).set(h).expect(404);
    await ctx.http().get(`/v1/children/${cid}/usage?from=2026-01-01&to=2026-01-02`).set(h).expect(404);
    await ctx.http().post(`/v1/children/${cid}/pairings`).set(h).send({ guardianConsent: true, policyVersion: '1' }).expect(404);
    await ctx.http().post(`/v1/children/${cid}/apps/block`).set(h).send({ packageName: 'com.tiktok.app' }).expect(404);
    await ctx.http().put(`/v1/children/${cid}/limits`).set(h).send({ limits: [] }).expect(404);
    await ctx.http().delete(`/v1/devices/${a.device.deviceId}`).set(h).expect(404);
    await ctx.http().post(`/v1/devices/${a.device.deviceId}/sync`).set(h).expect(404);
    await ctx.http().post(`/v1/families/${a.parent.familyId}/children`).set(h).send({ displayName: 'Evil', birthYear: 2010 }).expect(404);
  });

  it("another family's command ids are not readable or retryable", async () => {
    const a = await familyWithDevice(ctx);
    const other = await registerParent(ctx, 'Other');
    const r = await ctx.http().post(`/v1/children/${a.child.id}/apps/block`).set(auth(a.parent.token)).send({ packageName: 'com.tiktok.app' }).expect(200);
    const id = r.body.commands[0].id;
    await ctx.http().get(`/v1/commands/${id}`).set(auth(other.token)).expect(404);
    await ctx.http().post(`/v1/commands/${id}/retry`).set(auth(other.token)).expect(404);
    await ctx.http().get(`/v1/commands/${id}`).set(auth(a.parent.token)).expect(200);
  });

  it('a device cannot act on another device\'s command', async () => {
    const a = await familyWithDevice(ctx);
    const b = await familyWithDevice(ctx);
    const r = await ctx.http().post(`/v1/children/${a.child.id}/apps/block`).set(auth(a.parent.token)).send({ packageName: 'com.tiktok.app' }).expect(200);
    const id = r.body.commands[0].id;
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(b.deviceAuth).send({ status: 'RECEIVED' }).expect(404);
    const pending = await ctx.http().get('/v1/device/commands/pending').set(b.deviceAuth).expect(200);
    expect(pending.body).toHaveLength(0);
  });

  it('realms are separate: a device token cannot call parent routes and vice versa', async () => {
    const a = await familyWithDevice(ctx);
    await ctx.http().get('/v1/me').set(a.deviceAuth).expect(401);
    await ctx.http().get('/v1/children/' + a.child.id).set(a.deviceAuth).expect(401);
    await ctx.http().get('/v1/device/policy').set(auth(a.parent.token)).expect(401);
  });

  it('admin routes need the ADMIN role', async () => {
    const p = await registerParent(ctx);
    await ctx.http().get('/v1/admin/stats').set(auth(p.token)).expect(403);
    await ctx.http().get('/v1/admin/stats').expect(401);
    await ctx.prisma.user.update({ where: { id: p.userId }, data: { role: 'ADMIN' } });
    const r = await ctx.http().get('/v1/admin/stats').set(auth(p.token)).expect(200);
    expect(r.body.users).toBeGreaterThan(0);
  });

  it('a suspended user is locked out immediately even with a valid token', async () => {
    const p = await registerParent(ctx);
    await ctx.http().get('/v1/me').set(auth(p.token)).expect(200);
    await ctx.prisma.user.update({ where: { id: p.userId }, data: { status: 'SUSPENDED' } });
    await ctx.http().get('/v1/me').set(auth(p.token)).expect(401);
  });

  it('free plan allows one child; the second is refused with PLAN_LIMIT', async () => {
    const p = await registerParent(ctx);
    const url = `/v1/families/${p.familyId}/children`;
    await ctx.http().post(url).set(auth(p.token)).send({ displayName: 'One', birthYear: 2012 }).expect(201);
    const r = await ctx.http().post(url).set(auth(p.token)).send({ displayName: 'Two', birthYear: 2014 }).expect(403);
    expect(r.body.error).toBe('PLAN_LIMIT');
  });
});
