import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

async function newChildWithCode(c: Ctx) {
  const p = await registerParent(c);
  const child = (await c.http().post(`/v1/families/${p.familyId}/children`).set(auth(p.token)).send({ displayName: 'Mona', birthYear: 2015 }).expect(201)).body;
  const pair = (await c.http().post(`/v1/children/${child.id}/pairings`).set(auth(p.token)).send({ guardianConsent: true, policyVersion: '2026-01' }).expect(201)).body;
  return { p, child, code: pair.code as string };
}
const consent = { accepted: true, policyVersion: '2026-01' };

describe('device pairing', () => {
  it('pairs with a valid code, records both consents, notifies guardians and returns the signing key', async () => {
    const f = await familyWithDevice(ctx);
    expect(f.device.serverPublicKey).toContain('BEGIN PUBLIC KEY');
    const kinds = (await ctx.prisma.consentRecord.findMany({ where: { childId: f.child.id } })).map((c) => c.kind).sort();
    expect(kinds).toEqual(['CHILD_ACKNOWLEDGEMENT', 'GUARDIAN_CONSENT']);
    const n = await ctx.http().get('/v1/notifications?unread=true').set(auth(f.parent.token)).expect(200);
    expect(n.body.some((x: { type: string }) => x.type === 'DEVICE_PAIRED')).toBe(true);
  });

  it('stores only a hash of the code and a code works exactly once', async () => {
    const { child, code } = await newChildWithCode(ctx);
    const rows = await ctx.prisma.devicePairing.findMany({ where: { childId: child.id } });
    expect(rows.some((r) => r.codeHash === code)).toBe(false);
    const body = { code, deviceName: 'Tab', consent };
    await ctx.http().post('/v1/device/pair').send(body).expect(200);
    await ctx.http().post('/v1/device/pair').send(body).expect(400);
  });

  it('rejects unknown, expired and consent-less pairing', async () => {
    const { child, code } = await newChildWithCode(ctx);
    await ctx.http().post('/v1/device/pair').send({ code: '000000', deviceName: 'X', consent }).expect(400);
    await ctx.http().post('/v1/device/pair').send({ code, deviceName: 'X', consent: { accepted: false, policyVersion: '1' } }).expect(400);
    await ctx.http().post('/v1/device/pair').send({ code, deviceName: 'X' }).expect(400);
    await ctx.prisma.devicePairing.updateMany({ where: { childId: child.id }, data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 20 * 60_000) } });
    await ctx.http().post('/v1/device/pair').send({ code, deviceName: 'X', consent }).expect(400);
  });

  it('creating a new code cancels the previous one', async () => {
    const { p, child, code } = await newChildWithCode(ctx);
    await ctx.http().post(`/v1/children/${child.id}/pairings`).set(auth(p.token)).send({ guardianConsent: true, policyVersion: '1' }).expect(201);
    await ctx.http().post('/v1/device/pair').send({ code, deviceName: 'X', consent }).expect(400);
  });

  it('pairing requires the guardian consent flag', async () => {
    const p = await registerParent(ctx);
    const child = (await ctx.http().post(`/v1/families/${p.familyId}/children`).set(auth(p.token)).send({ displayName: 'K', birthYear: 2015 }).expect(201)).body;
    await ctx.http().post(`/v1/children/${child.id}/pairings`).set(auth(p.token)).send({ guardianConsent: false, policyVersion: '1' }).expect(400);
  });

  it('device refresh rotates and reuse revokes the chain', async () => {
    const f = await familyWithDevice(ctx);
    const r1 = (await ctx.http().post('/v1/device/auth/refresh').send({ refreshToken: f.device.refreshToken }).expect(200)).body;
    await ctx.http().post('/v1/device/auth/refresh').send({ refreshToken: f.device.refreshToken }).expect(401);
    await ctx.http().post('/v1/device/auth/refresh').send({ refreshToken: r1.refreshToken }).expect(401);
  });

  it('unpairing cuts off the device immediately', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200);
    await ctx.http().delete(`/v1/devices/${f.device.deviceId}`).set(auth(f.parent.token)).expect(200);
    await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(401);
    await ctx.http().post('/v1/device/auth/refresh').send({ refreshToken: f.device.refreshToken }).expect(401);
  });

  it('heartbeat updates last seen and a revoked permission alerts the parent', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({ permissionsOk: false, appVersion: '0.2.0' }).expect(200);
    const d = await ctx.prisma.device.findUniqueOrThrow({ where: { id: f.device.deviceId } });
    expect(d.appVersion).toBe('0.2.0');
    const n = await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200);
    expect(n.body.some((x: { title: string }) => x.title === 'Permission turned off')).toBe(true);
  });
});
