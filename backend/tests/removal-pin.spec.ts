import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { hashPin, isWeakPin, verifyPin } from '../src/common/removal-pin';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const put = (f: F, pin: unknown) => ctx.http().put(`/v1/children/${f.child.id}/removal-pin`).set(auth(f.parent.token)).send({ pin });
const alerts = (f: F, kind: string) => ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } }).then((rows) => rows.filter((n) => (n.data as { kind?: string } | null)?.kind === kind));

describe('removal password hashing', () => {
  it('verifies the right password only, and salts every hash differently', () => {
    const a = hashPin('482915', 1000), b = hashPin('482915', 1000);
    expect(a.hash).not.toBe(b.hash);
    expect(a.salt).not.toBe(b.salt);
    expect(verifyPin('482915', a)).toBe(true);
    expect(verifyPin('482916', a)).toBe(false);
    expect(verifyPin('', a)).toBe(false);
  });

  it('refuses the patterns everyone tries first', () => {
    for (const p of ['000000', '111111', '123456', '654321', '12345678', '121212']) expect(isWeakPin(p)).toBe(true);
    for (const p of ['482915', '90317264']) expect(isWeakPin(p)).toBe(false);
  });
});

describe('setting the removal password', () => {
  it('starts unset, then stores only a hash and tells the parent it is set', async () => {
    const f = await familyWithDevice(ctx);
    expect((await ctx.http().get(`/v1/children/${f.child.id}/removal-pin`).set(auth(f.parent.token)).expect(200)).body).toMatchObject({ set: false, setAt: null });

    const r = await put(f, '482915').expect(200);
    expect(r.body.set).toBe(true);
    expect(JSON.stringify(r.body)).not.toContain('482915');

    const status = (await ctx.http().get(`/v1/children/${f.child.id}/removal-pin`).set(auth(f.parent.token)).expect(200)).body;
    expect(status.set).toBe(true);
    expect(status.setAt).toBeTruthy();
    expect(JSON.stringify(status)).not.toMatch(/hash|salt/i);

    const row = await ctx.prisma.childProfile.findUniqueOrThrow({ where: { id: f.child.id } });
    expect(row.removalPinHash).toBeTruthy();
    expect(JSON.stringify(row)).not.toContain('482915');
    expect(verifyPin('482915', { salt: row.removalPinSalt!, hash: row.removalPinHash!, iterations: row.removalPinIterations! })).toBe(true);
  });

  it('rejects short, long, non-numeric and simple-pattern passwords', async () => {
    const f = await familyWithDevice(ctx);
    for (const bad of ['12345', '123456789', 'abcdef', '12 456', 482915, null, '']) await put(f, bad).expect(400);
    await put(f, '123456').expect(400);
    await put(f, '000000').expect(400);
    expect((await ctx.prisma.childProfile.findUniqueOrThrow({ where: { id: f.child.id } })).removalPinHash).toBeNull();
  });

  it('is audited, never logs the password, and changing it replaces the hash', async () => {
    const f = await familyWithDevice(ctx);
    await put(f, '482915').expect(200);
    const first = (await ctx.prisma.childProfile.findUniqueOrThrow({ where: { id: f.child.id } })).removalPinHash;
    await put(f, '903172').expect(200);
    const second = await ctx.prisma.childProfile.findUniqueOrThrow({ where: { id: f.child.id } });
    expect(second.removalPinHash).not.toBe(first);
    expect(verifyPin('903172', { salt: second.removalPinSalt!, hash: second.removalPinHash!, iterations: second.removalPinIterations! })).toBe(true);
    const logs = await ctx.prisma.auditLog.findMany({ where: { entityId: f.child.id, action: 'REMOVAL_PIN_SET' } });
    expect(logs.length).toBe(2);
    expect(JSON.stringify(logs, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))).not.toMatch(/482915|903172/);
  });

  it('can be removed again', async () => {
    const f = await familyWithDevice(ctx);
    await put(f, '482915').expect(200);
    const r = await ctx.http().delete(`/v1/children/${f.child.id}/removal-pin`).set(auth(f.parent.token)).expect(200);
    expect(r.body.set).toBe(false);
    const row = await ctx.prisma.childProfile.findUniqueOrThrow({ where: { id: f.child.id } });
    expect([row.removalPinHash, row.removalPinSalt, row.removalPinIterations, row.removalPinSetAt]).toEqual([null, null, null, null]);
    expect((await ctx.prisma.auditLog.findMany({ where: { entityId: f.child.id, action: 'REMOVAL_PIN_CLEARED' } })).length).toBe(1);
  });

  it('a stranger cannot read, set or clear it', async () => {
    const f = await familyWithDevice(ctx);
    const stranger = await registerParent(ctx, 'Stranger');
    const a = auth(stranger.token);
    await ctx.http().get(`/v1/children/${f.child.id}/removal-pin`).set(a).expect(404);
    await ctx.http().put(`/v1/children/${f.child.id}/removal-pin`).set(a).send({ pin: '482915' }).expect(404);
    await ctx.http().delete(`/v1/children/${f.child.id}/removal-pin`).set(a).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/removal-pin`).expect(401);
  });
});

describe('what the phone and the parent receive', () => {
  it('the phone gets the salt and hash in its signed policy, never the password', async () => {
    const f = await familyWithDevice(ctx);
    expect((await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body.removalPin).toBeNull();
    await put(f, '482915').expect(200);
    const p = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(p.removalPin).toMatchObject({ iterations: expect.any(Number), salt: expect.any(String), hash: expect.any(String) });
    expect(verifyPin('482915', p.removalPin)).toBe(true);
    expect(JSON.stringify(p)).not.toContain('482915');
    expect(typeof p.signature).toBe('string');
  });

  it('the parent policy view says it is set but never shows the hash', async () => {
    const f = await familyWithDevice(ctx);
    await put(f, '482915').expect(200);
    const p = (await ctx.http().get(`/v1/children/${f.child.id}/policy`).set(auth(f.parent.token)).expect(200)).body;
    expect(p.removalPinSet).toBe(true);
    expect(p.removalPin).toBeUndefined();
    const row = await ctx.prisma.childProfile.findUniqueOrThrow({ where: { id: f.child.id } });
    expect(JSON.stringify(p)).not.toContain(row.removalPinHash!);
  });

  it('sends the phone a command, and the parent-facing command view carries no hash', async () => {
    const f = await familyWithDevice(ctx);
    const r = await put(f, '482915').expect(200);
    expect(r.body.commands).toHaveLength(1);
    expect(r.body.commands[0].type).toBe('UPDATE_REMOVAL_PIN');
    const row = await ctx.prisma.childProfile.findUniqueOrThrow({ where: { id: f.child.id } });
    expect(JSON.stringify(r.body)).not.toContain(row.removalPinHash!);
    const list = (await ctx.http().get(`/v1/children/${f.child.id}/commands`).set(auth(f.parent.token)).expect(200)).body;
    expect(JSON.stringify(list)).not.toContain(row.removalPinHash!);
  });
});

describe('the phone reports the removal password', () => {
  const event = (f: F, body: Record<string, unknown>) => ctx.http().post('/v1/device/removal-pin-events').set(f.deviceAuth).send(body);

  it('a run of wrong tries alerts the family once per 10 minutes', async () => {
    const f = await familyWithDevice(ctx);
    await event(f, { event: 'WRONG_ATTEMPTS', attempts: 5 }).expect(200);
    await event(f, { event: 'WRONG_ATTEMPTS', attempts: 5 }).expect(200);
    const n = await alerts(f, 'REMOVAL_PIN_FAILED');
    expect(n).toHaveLength(1);
    expect(n[0].title).toContain('Wrong removal password');
    expect(n[0].body).toContain('5 times');
    expect(n[0].body).toContain('still on');
  });

  it('a removal allowed by the password unpairs the device, tells the family and is audited', async () => {
    const f = await familyWithDevice(ctx);
    await event(f, { event: 'REMOVED' }).expect(200);
    const n = await alerts(f, 'REMOVED_WITH_PIN');
    expect(n).toHaveLength(1);
    expect(n[0].body).toContain('no longer protected');
    expect((await ctx.prisma.device.findUniqueOrThrow({ where: { id: f.device.deviceId } })).status).toBe('UNPAIRED');
    expect((await ctx.prisma.auditLog.findMany({ where: { entityId: f.device.deviceId, action: 'DEVICE_REMOVED_WITH_PIN' } })).length).toBe(1);
    await ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({}).expect(401); // credentials are revoked
  });

  it('rejects unknown events, needs a device login and is not open to parents', async () => {
    const f = await familyWithDevice(ctx);
    await event(f, { event: 'SOMETHING' }).expect(400);
    await event(f, { event: 'WRONG_ATTEMPTS', attempts: 0 }).expect(400);
    await ctx.http().post('/v1/device/removal-pin-events').send({ event: 'REMOVED' }).expect(401);
    await ctx.http().post('/v1/device/removal-pin-events').set(auth(f.parent.token)).send({ event: 'REMOVED' }).expect(401);
  });

  it('urgent kinds ring even in quiet hours', async () => {
    const { URGENT_KINDS } = await import('../src/notifications/notifications.service');
    expect(URGENT_KINDS.has('REMOVAL_PIN_FAILED')).toBe(true);
    expect(URGENT_KINDS.has('REMOVED_WITH_PIN')).toBe(true);
  });
});
