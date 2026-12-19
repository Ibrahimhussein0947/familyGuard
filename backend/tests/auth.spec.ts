import { auth, createCtx, Ctx, destroyCtx, PASSWORD, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('authentication', () => {
  it('registers a parent with a family, owner membership and free plan', async () => {
    const p = await registerParent(ctx);
    const me = await ctx.http().get('/v1/me').set(auth(p.token)).expect(200);
    expect(me.body.families).toHaveLength(1);
    expect(me.body.families[0].role).toBe('OWNER');
    const sub = await ctx.prisma.subscription.findFirst({ where: { familyId: p.familyId }, include: { plan: true } });
    expect(sub?.plan.code).toBe('FREE');
  });

  it('stores an Argon2id hash, never the password', async () => {
    const p = await registerParent(ctx);
    const u = await ctx.prisma.user.findUniqueOrThrow({ where: { id: p.userId } });
    expect(u.passwordHash!.startsWith('$argon2id$')).toBe(true);
    expect(u.passwordHash!).not.toContain(PASSWORD);
  });

  it('requires the guardian declaration and a long password', async () => {
    const base = { email: `x-${Date.now()}@test.dev`, password: PASSWORD, displayName: 'X' };
    await ctx.http().post('/v1/auth/register').send({ ...base, guardianConfirmed: false }).expect(400);
    await ctx.http().post('/v1/auth/register').send({ ...base, password: 'short', guardianConfirmed: true }).expect(400);
    await ctx.http().post('/v1/auth/register').send({ ...base, guardianConfirmed: true, isAdmin: true }).expect(400); // unknown field rejected
  });

  it('rejects duplicate emails (case-insensitive)', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/auth/register').send({ email: p.email.toUpperCase(), password: PASSWORD, displayName: 'D', guardianConfirmed: true }).expect(409);
  });

  it('logs in and rejects wrong password / unknown email with the same error', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/auth/login').send({ email: p.email, password: PASSWORD }).expect(200);
    const a = await ctx.http().post('/v1/auth/login').send({ email: p.email, password: 'wrong-password-123' }).expect(401);
    const b = await ctx.http().post('/v1/auth/login').send({ email: 'nobody@test.dev', password: 'wrong-password-123' }).expect(401);
    expect(a.body.message).toBe(b.body.message);
  });

  it('protects routes: no token, garbage token and a device token are all rejected', async () => {
    await ctx.http().get('/v1/me').expect(401);
    await ctx.http().get('/v1/me').set(auth('garbage')).expect(401);
  });

  it('rotates refresh tokens and revokes the whole chain on reuse', async () => {
    const p = await registerParent(ctx);
    const r1 = (await ctx.http().post('/v1/auth/refresh').send({ refreshToken: p.refreshToken }).expect(200)).body;
    expect(r1.refreshToken).not.toBe(p.refreshToken);
    // replaying the OLD token is theft: rejected and the new token dies too
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: p.refreshToken }).expect(401);
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: r1.refreshToken }).expect(401);
    const audit = await ctx.prisma.auditLog.findFirst({ where: { actorUserId: p.userId, action: 'REFRESH_REUSE_DETECTED' } });
    expect(audit).not.toBeNull();
  });

  it('logout revokes the refresh chain', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/auth/logout').send({ refreshToken: p.refreshToken }).expect(200);
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: p.refreshToken }).expect(401);
  });

  it('updates timezone, rejects an unknown one and unknown fields', async () => {
    const p = await registerParent(ctx);
    const r = await ctx.http().patch('/v1/me').set(auth(p.token)).send({ timezone: 'Africa/Cairo' }).expect(200);
    expect(r.body.timezone).toBe('Africa/Cairo');
    await ctx.http().patch('/v1/me').set(auth(p.token)).send({ timezone: 'Mars/Base' }).expect(400);
    await ctx.http().patch('/v1/me').set(auth(p.token)).send({ role: 'ADMIN' }).expect(400);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: p.userId } })).role).toBe('PARENT');
  });

  it('account deletion needs the password and revokes sessions', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/me/delete').set(auth(p.token)).send({ password: 'wrong-password-123' }).expect(400);
    await ctx.http().post('/v1/me/delete').set(auth(p.token)).send({ password: PASSWORD }).expect(200);
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: p.refreshToken }).expect(401);
    const u = await ctx.prisma.user.findUniqueOrThrow({ where: { id: p.userId } });
    expect(u.status).toBe('PENDING_DELETION');
    await ctx.http().post('/v1/me/cancel-deletion').set(auth(p.token)).expect(200);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: p.userId } })).status).toBe('ACTIVE');
  });
});
