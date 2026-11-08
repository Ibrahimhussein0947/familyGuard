import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

async function admin() {
  const a = await registerParent(ctx, 'Admin');
  await ctx.prisma.user.update({ where: { id: a.userId }, data: { role: 'ADMIN' } });
  return a;
}

describe('admin operations', () => {
  it('every admin route rejects parents and anonymous callers', async () => {
    const p = await registerParent(ctx);
    const id = p.userId;
    const routes: [string, string][] = [
      ['get', '/v1/admin/users'], ['get', '/v1/admin/families'], ['get', '/v1/admin/plans'], ['get', '/v1/admin/devices/health'],
      ['get', '/v1/admin/command-failures'], ['get', '/v1/admin/signups'], ['get', '/v1/admin/audit'],
      ['post', `/v1/admin/users/${id}/suspend`], ['post', `/v1/admin/users/${id}/reactivate`], ['post', `/v1/admin/users/${id}/revoke-sessions`],
      ['put', `/v1/admin/families/${p.familyId}/plan`], ['patch', '/v1/admin/plans/FREE'],
    ];
    for (const [m, url] of routes) {
      await (ctx.http() as never as Record<string, (u: string) => any>)[m](url).set(auth(p.token)).expect(403);
      await (ctx.http() as never as Record<string, (u: string) => any>)[m](url).expect(401);
    }
  });

  it('suspend locks the user out at once, revokes sessions, is audited, and can be undone', async () => {
    const a = await admin();
    const p = await registerParent(ctx);
    await ctx.http().post(`/v1/admin/users/${p.userId}/suspend`).set(auth(a.token)).send({ reason: 'abuse report' }).expect(201);
    await ctx.http().get('/v1/me').set(auth(p.token)).expect(401);
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: p.refreshToken }).expect(401);
    const trail = await ctx.http().get('/v1/admin/audit?action=ADMIN_USER_SUSPENDED').set(auth(a.token)).expect(200);
    expect(trail.body[0]).toMatchObject({ action: 'ADMIN_USER_SUSPENDED', actorEmail: a.email });
    expect(trail.body[0].metadata).toBeUndefined();

    await ctx.http().post(`/v1/admin/users/${p.userId}/reactivate`).set(auth(a.token)).expect(201);
    await ctx.http().get('/v1/me').set(auth(p.token)).expect(200);
    await ctx.http().post(`/v1/admin/users/${p.userId}/reactivate`).set(auth(a.token)).expect(409); // not suspended any more
  });

  it('an admin cannot suspend themselves or another admin, and unknown users are 404', async () => {
    const a = await admin();
    const b = await admin();
    await ctx.http().post(`/v1/admin/users/${a.userId}/suspend`).set(auth(a.token)).send({}).expect(400);
    await ctx.http().post(`/v1/admin/users/${b.userId}/suspend`).set(auth(a.token)).send({}).expect(409);
    await ctx.http().post('/v1/admin/users/00000000-0000-4000-8000-000000000000/suspend').set(auth(a.token)).send({}).expect(404);
  });

  it('revoke-sessions ends refresh but leaves the account usable', async () => {
    const a = await admin();
    const p = await registerParent(ctx);
    const r = await ctx.http().post(`/v1/admin/users/${p.userId}/revoke-sessions`).set(auth(a.token)).expect(201);
    expect(r.body.revoked).toBeGreaterThan(0);
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: p.refreshToken }).expect(401);
    await ctx.http().post('/v1/auth/login').send({ email: p.email, password: 'correct-horse-battery' }).expect(200);
  });

  it('user and family lists search by email and return no child details', async () => {
    const a = await admin();
    const f = await familyWithDevice(ctx);
    const users = await ctx.http().get(`/v1/admin/users?q=${encodeURIComponent(f.parent.email)}`).set(auth(a.token)).expect(200);
    expect(users.body.total).toBe(1);
    expect(users.body.items[0]).toMatchObject({ email: f.parent.email, status: 'ACTIVE', families: 1 });
    const fams = await ctx.http().get(`/v1/admin/families?q=${encodeURIComponent(f.parent.email)}`).set(auth(a.token)).expect(200);
    expect(fams.body.items[0]).toMatchObject({ ownerEmail: f.parent.email, plan: 'FREE', children: 1, devices: 1 });
    expect(JSON.stringify(fams.body)).not.toContain('Ali'); // child names are never exposed
    await ctx.http().get('/v1/admin/users?take=1000').set(auth(a.token)).expect(400);
    await ctx.http().get('/v1/admin/users?role=ROOT').set(auth(a.token)).expect(400);
  });

  it('plan changes respect the active flag and the child limit, and are audited', async () => {
    const a = await admin();
    const p = await registerParent(ctx);
    const code = `T${Date.now().toString(36).toUpperCase()}`.replace(/[0-9]/g, 'X').slice(0, 12);
    const plan = await ctx.prisma.subscriptionPlan.create({ data: { code, name: 'Test', priceCents: 100, maxChildren: 1, features: {}, active: true } });
    try {
      await ctx.http().put(`/v1/admin/families/${p.familyId}/plan`).set(auth(a.token)).send({ planCode: code }).expect(200);
      const fams = await ctx.http().get(`/v1/admin/families?q=${encodeURIComponent(p.email)}`).set(auth(a.token));
      expect(fams.body.items[0].plan).toBe(code);

      await ctx.http().patch(`/v1/admin/plans/${code}`).set(auth(a.token)).send({ active: false }).expect(200);
      await ctx.http().put(`/v1/admin/families/${p.familyId}/plan`).set(auth(a.token)).send({ planCode: code }).expect(409);
      await ctx.http().put(`/v1/admin/families/${p.familyId}/plan`).set(auth(a.token)).send({ planCode: 'NOPE_PLAN' }).expect(404);

      // a downgrade below the number of children is refused
      await ctx.prisma.subscriptionPlan.update({ where: { code }, data: { active: true, maxChildren: 5 } });
      await ctx.http().put(`/v1/admin/families/${p.familyId}/plan`).set(auth(a.token)).send({ planCode: code }).expect(200);
      for (const n of ['One', 'Two']) await ctx.http().post(`/v1/families/${p.familyId}/children`).set(auth(p.token)).send({ displayName: n, birthYear: 2013 }).expect(201);
      await ctx.http().patch(`/v1/admin/plans/${code}`).set(auth(a.token)).send({ maxChildren: 1 }).expect(409);
      await ctx.http().patch(`/v1/admin/plans/${code}`).set(auth(a.token)).send({ maxChildren: 3, priceCents: 250 }).expect(200);
      await ctx.http().patch(`/v1/admin/plans/${code}`).set(auth(a.token)).send({ features: {} }).expect(400); // flags are not editable here
      const trail = await ctx.http().get('/v1/admin/audit?action=ADMIN_PLAN').set(auth(a.token)).expect(200);
      expect(trail.body.length).toBeGreaterThan(0);
    } finally {
      await ctx.prisma.subscription.deleteMany({ where: { planId: plan.id } });
      await ctx.prisma.subscriptionPlan.delete({ where: { code } }).catch(() => undefined);
    }
  });

  it('FREE can never be deactivated', async () => {
    const a = await admin();
    await ctx.http().patch('/v1/admin/plans/FREE').set(auth(a.token)).send({ active: false }).expect(409);
  });

  it('fleet health, command failures and signups return aggregates', async () => {
    const a = await admin();
    await familyWithDevice(ctx);
    const h = await ctx.http().get('/v1/admin/devices/health').set(auth(a.token)).expect(200);
    expect(h.body.activeDevices).toBeGreaterThan(0);
    expect(h.body.byEnforcementTier.STRONG).toBeGreaterThan(0);
    await ctx.http().get('/v1/admin/command-failures').set(auth(a.token)).expect(200);
    const s = await ctx.http().get('/v1/admin/signups').set(auth(a.token)).expect(200);
    expect(Array.isArray(s.body)).toBe(true);
  });
});
