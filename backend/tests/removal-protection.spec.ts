import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const beat = (f: F, body: Record<string, unknown>) => ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send(body);
const alerts = (f: F, kind: string) => ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } }).then((rows) => rows.filter((n) => (n.data as { kind?: string } | null)?.kind === kind));
const listed = async (f: F) => (await ctx.http().get(`/v1/children/${f.child.id}/devices`).set(auth(f.parent.token)).expect(200)).body[0];

describe('removal protection status', () => {
  it('defaults to NONE, is stored from the heartbeat and shown to the parent', async () => {
    const f = await familyWithDevice(ctx);
    expect((await listed(f)).removalProtection).toBe('NONE');
    await beat(f, { removalProtection: 'LOCKED' }).expect(200);
    expect((await listed(f)).removalProtection).toBe('LOCKED');
    await beat(f, { appVersion: '1.0' }).expect(200); // a heartbeat without the field leaves it alone
    expect((await listed(f)).removalProtection).toBe('LOCKED');
  });

  it('rejects unknown values', async () => {
    const f = await familyWithDevice(ctx);
    await beat(f, { removalProtection: 'SUPER' }).expect(400);
    await beat(f, { removalProtection: true }).expect(400);
  });

  it('losing protection alerts every guardian straight away; gaining or keeping it does not', async () => {
    const f = await familyWithDevice(ctx);
    const second = await registerParent(ctx, 'Second');
    await ctx.prisma.familyMember.create({ data: { familyId: f.parent.familyId, userId: second.userId, role: 'GUARDIAN' } });

    await beat(f, { removalProtection: 'NONE' }); // already NONE
    await beat(f, { removalProtection: 'ADMIN' }); // upgrade
    await beat(f, { removalProtection: 'ADMIN' }); // unchanged
    expect(await alerts(f, 'PROTECTION_LOST')).toHaveLength(0);

    await beat(f, { removalProtection: 'NONE' }).expect(200); // admin switched off
    const lost = await alerts(f, 'PROTECTION_LOST');
    expect(lost).toHaveLength(1);
    expect(lost[0].body).toContain('can now be uninstalled');
    expect(await ctx.prisma.notification.count({ where: { userId: second.userId, type: 'RESTRICTION_FAILED' } })).toBe(1);

    await beat(f, { removalProtection: 'LOCKED' });
    await beat(f, { removalProtection: 'ADMIN' }).expect(200); // weakened, not gone
    const all = await alerts(f, 'PROTECTION_LOST');
    expect(all).toHaveLength(2);
    expect(all[0].body + all[1].body).toContain('was weakened');
  });
});

describe('child asks to remove the app', () => {
  it('notifies the guardians, changes nothing, and is limited to once per 10 minutes per device', async () => {
    const f = await familyWithDevice(ctx);
    const r = await ctx.http().post('/v1/device/removal-requests').set(f.deviceAuth).send({ reason: 'I need space for photos' }).expect(200);
    expect(r.body.sent).toBe(true);
    const [n] = await alerts(f, 'REMOVAL_REQUEST');
    expect(n.title).toContain('asked to remove FamilyGuard');
    expect(n.body).toContain('I need space for photos');
    expect(n.data).toMatchObject({ kind: 'REMOVAL_REQUEST', deviceId: f.device.deviceId, childId: f.child.id });

    const again = await ctx.http().post('/v1/device/removal-requests').set(f.deviceAuth).send({}).expect(200);
    expect(again.body.sent).toBe(false);
    expect(await alerts(f, 'REMOVAL_REQUEST')).toHaveLength(1);

    // nothing was removed or revoked
    expect((await listed(f)).status).toBe('ACTIVE');
    await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200);
  });

  it('works only with a device token and validates the reason', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/removal-requests').send({}).expect(401);
    await ctx.http().post('/v1/device/removal-requests').set(auth(f.parent.token)).send({}).expect(401); // a parent token is the wrong realm
    await ctx.http().post('/v1/device/removal-requests').set(f.deviceAuth).send({ reason: 'x'.repeat(301) }).expect(400);
    await ctx.http().post('/v1/device/removal-requests').set(f.deviceAuth).send({ extra: 1 }).expect(400);
  });

  it('only the family sees it, and approving means removing the device, which revokes it', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/removal-requests').set(f.deviceAuth).send({}).expect(200);
    const stranger = await registerParent(ctx, 'Stranger');
    expect(await ctx.prisma.notification.count({ where: { userId: stranger.userId } })).toBe(0);
    await ctx.http().delete(`/v1/devices/${f.device.deviceId}`).set(auth(stranger.token)).expect(404);
    await ctx.http().delete(`/v1/devices/${f.device.deviceId}`).set(auth(f.parent.token)).expect(200); // the family's decision
    await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(401); // the phone learns it was released
  });
});
