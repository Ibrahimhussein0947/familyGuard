// Rate limiting is ON for this file (the others disable it).
process.env.FG_DISABLE_THROTTLE = '0';

import { auth, createCtx, Ctx, destroyCtx, PASSWORD, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('security controls', () => {
  it('rate-limits login attempts per client (brute force)', async () => {
    const p = await registerParent(ctx); // 1 of 5 register calls
    const codes: number[] = [];
    for (let i = 0; i < 14; i++) codes.push((await ctx.http().post('/v1/auth/login').send({ email: p.email, password: `wrong-password-${i}` })).status);
    expect(codes.filter((c) => c === 401).length).toBe(10);
    expect(codes.filter((c) => c === 429).length).toBe(4);
    // even the right password is blocked while throttled
    await ctx.http().post('/v1/auth/login').send({ email: p.email, password: PASSWORD }).expect(429);
  });

  it('rate-limits pairing-code guessing', async () => {
    const codes: number[] = [];
    for (let i = 0; i < 8; i++) codes.push((await ctx.http().post('/v1/device/pair').send({ code: String(100000 + i), deviceName: 'x', consent: { accepted: true, policyVersion: '1' } })).status);
    expect(codes.filter((c) => c === 400).length).toBe(5);
    expect(codes.filter((c) => c === 429).length).toBe(3);
  });

  it('sets security headers and hides the framework', async () => {
    const r = await ctx.http().get('/v1/health').expect(200);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['strict-transport-security']).toBeDefined();
    expect(r.headers['x-powered-by']).toBeUndefined();
  });

  it('never leaks SQL or stack traces on bad input', async () => {
    const p = await registerParent(ctx);
    const r = await ctx.http().get("/v1/children/not-a-uuid'--").set(auth(p.token)).expect(400);
    expect(JSON.stringify(r.body)).not.toMatch(/prisma|select|stack|postgres/i);
  });

  it('rejects mass-assignment of privileged fields', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post(`/v1/families/${p.familyId}/children`).set(auth(p.token)).send({ displayName: 'K', birthYear: 2014, familyId: 'x' }).expect(400);
  });
});
