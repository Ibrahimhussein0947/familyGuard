import { CommandsService } from '../src/commands/commands.service';
import { FindPhoneService } from '../src/find/find.service';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx; let find: FindPhoneService; let commands: CommandsService;
beforeAll(async () => { ctx = await createCtx(); find = ctx.app.get(FindPhoneService); commands = ctx.app.get(CommandsService); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const kindOf = (n: { data: unknown }) => (n.data as { kind?: string } | null)?.kind;
const alerts = async (f: F, kind: string) =>
  (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } })).filter((n) => kindOf(n) === kind);
const dev = (f: F) => f.device.deviceId;
const p = (f: F) => auth(f.parent.token);
const shareOn = (f: F) => ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(p(f)).send({ enabled: true }).expect(200);
const fix = (lat: number, lng: number, extra: object = {}) => ({ latitude: lat, longitude: lng, capturedAt: new Date().toISOString(), accuracyM: 10, ...extra });
const postFix = (f: F, ...fixes: object[]) => ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes });
const status = async (f: F) => (await ctx.http().get(`/v1/devices/${dev(f)}/find`).set(p(f)).expect(200)).body;
const lost = (f: F, body: object) => ctx.http().put(`/v1/devices/${dev(f)}/lost-mode`).set(p(f)).send(body);
const report = (f: F, id: string, st: string, result: object = {}) => ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: st, result });

describe('last known location, and what it is allowed to show', () => {
  it('with sharing off nothing is shown, even though a fix may be stored from before', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.prisma.deviceLocation.create({ data: { deviceId: dev(f), childId: f.child.id, latitude: 30, longitude: 31, capturedAt: new Date() } });
    const s = await status(f);
    expect(s.canLocate).toBe(false);
    expect(s.lastFix).toBeNull();
    expect(s.locationNote).toMatch(/lost mode/i);
  });

  it('a fix sent as the phone was switched off is accepted, keeps its time and reason, and an invented reason is refused', async () => {
    const f = await familyWithDevice(ctx);
    await shareOn(f);
    const shutAt = new Date(Date.now() - 3 * 3600_000).toISOString(); // saved at shutdown, delivered three hours later at the next start
    await postFix(f, { ...fix(30.0007, 31.0, { batteryPercent: 61, reason: 'SHUTDOWN' }), capturedAt: shutAt }).expect(200);
    const s = await status(f);
    expect(s.lastFix).toMatchObject({ latitude: 30.0007, batteryPercent: 61, reason: 'SHUTDOWN' });
    expect(new Date(s.lastFix.capturedAt).toISOString()).toBe(shutAt);
    await postFix(f, fix(30.0, 31.0, { reason: 'POWER_OFF' as never })).expect(400);
  });

  it('with sharing on it shows the last fix with its battery level, reason and the safe zone it is in', async () => {
    const f = await familyWithDevice(ctx);
    await shareOn(f);
    await ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(p(f)).send({ name: 'School', kind: 'SCHOOL', latitude: 30.0, longitude: 31.0, radiusM: 300 }).expect(201);
    await postFix(f, fix(30.0005, 31.0, { batteryPercent: 6, reason: 'LOW_BATTERY' })).expect(200);
    const s = await status(f);
    expect(s.canLocate).toBe(true);
    expect(s.lastFix).toMatchObject({ latitude: 30.0005, longitude: 31.0, batteryPercent: 6, reason: 'LOW_BATTERY', zoneName: 'School' });
    expect(s.device.batteryPercent).toBeNull(); // heartbeat battery is separate from the fix's battery
  });

  it('validates the extra fix fields', async () => {
    const f = await familyWithDevice(ctx); await shareOn(f);
    await postFix(f, fix(30, 31, { batteryPercent: 101 })).expect(400);
    await postFix(f, fix(30, 31, { reason: 'CURIOSITY' })).expect(400);
    await postFix(f, fix(30, 31, { batteryPercent: 20, reason: 'ROUTINE' })).expect(200);
  });
});

describe('locate now', () => {
  it('is refused while location sharing is off and lost mode is off, and says what to do', async () => {
    const f = await familyWithDevice(ctx);
    const r = await ctx.http().post(`/v1/devices/${dev(f)}/find/locate`).set(p(f)).expect(409);
    expect(r.body.message).toMatch(/turn on lost mode/i);
    expect(await ctx.prisma.remoteCommand.count({ where: { deviceId: dev(f), type: 'LOCATE_NOW' } })).toBe(0);
  });

  it('with sharing on it sends a signed LOCATE_NOW command; the phone answers and it shows as executed without a "restriction" notification', async () => {
    const f = await familyWithDevice(ctx); await shareOn(f);
    const c = (await ctx.http().post(`/v1/devices/${dev(f)}/find/locate`).set(p(f)).expect(200)).body;
    expect(c).toMatchObject({ type: 'LOCATE_NOW', status: expect.stringMatching(/PENDING|SENT/) });
    const pending = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body;
    const cmd = pending.find((x: { id: string }) => x.id === c.id);
    expect(cmd.signature).toBeTruthy();

    await postFix(f, fix(30.1, 31.1, { reason: 'LOCATE' })).expect(200);
    await report(f, c.id, 'EXECUTED', { verified: true }).expect(200);
    const s = await status(f);
    expect(s.locate.status).toBe('EXECUTED');
    expect(s.lastFix.reason).toBe('LOCATE');
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, type: 'RESTRICTION_APPLIED' } })).toBe(0);
  });

  it('a failure is reported as "could not locate", not as a restriction failure', async () => {
    const f = await familyWithDevice(ctx); await shareOn(f);
    const c = (await ctx.http().post(`/v1/devices/${dev(f)}/find/locate`).set(p(f)).expect(200)).body;
    await report(f, c.id, 'FAILED', { code: 'NO_PERMISSION' }).expect(200);
    const n = await alerts(f, 'FIND_FAILED');
    expect(n).toHaveLength(1);
    expect(n[0].title).toMatch(/Could not locate/);
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, type: 'RESTRICTION_FAILED' } })).toBe(0);
  });

  it('a request the phone never answers expires with a clear message', async () => {
    const f = await familyWithDevice(ctx); await shareOn(f);
    const c = (await ctx.http().post(`/v1/devices/${dev(f)}/find/locate`).set(p(f)).expect(200)).body;
    await commands.sweep(new Date(Date.now() + 31 * 60_000));
    const n = await alerts(f, 'FIND_UNANSWERED');
    expect(n).toHaveLength(1);
    expect(n[0].body).toMatch(/switched off or offline/);
    expect((await status(f)).locate.status).toBe('EXPIRED');
    expect(c.id).toBeTruthy();
  });

  it('strangers and unpaired devices cannot be used', async () => {
    const f = await familyWithDevice(ctx); const stranger = await registerParent(ctx); await shareOn(f);
    for (const [m, path, body] of [['get', '/find', undefined], ['post', '/find/locate', {}], ['post', '/find/ring', {}], ['put', '/lost-mode', { enabled: true }], ['post', '/erase', { confirm: true }], ['delete', '/erase', undefined]] as const) {
      const r = ctx.http()[m](`/v1/devices/${dev(f)}${path}`).set(auth(stranger.token));
      await (body === undefined ? r : r.send(body)).expect(404);
    }
    await ctx.http().delete(`/v1/devices/${dev(f)}`).set(p(f)).expect(200); // unpair
    await ctx.http().post(`/v1/devices/${dev(f)}/find/locate`).set(p(f)).expect(409);
  });
});

describe('ring', () => {
  it('works without any location permission, rings 30 s by default, and validates the length', async () => {
    const f = await familyWithDevice(ctx);
    const c = (await ctx.http().post(`/v1/devices/${dev(f)}/find/ring`).set(p(f)).send({}).expect(200)).body;
    expect(c.type).toBe('RING_DEVICE');
    const row = await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.payload).toEqual({ seconds: 30 });
    await ctx.http().post(`/v1/devices/${dev(f)}/find/ring`).set(p(f)).send({ seconds: 600 }).expect(400);
    await ctx.http().post(`/v1/devices/${dev(f)}/find/ring`).set(p(f)).send({ seconds: 2 }).expect(400);
    await ctx.http().post(`/v1/devices/${dev(f)}/find/ring`).set(p(f)).send({ seconds: 45 }).expect(200);
  });

  it('ringing twice replaces the first request instead of stacking them', async () => {
    const f = await familyWithDevice(ctx);
    const a = (await ctx.http().post(`/v1/devices/${dev(f)}/find/ring`).set(p(f)).send({}).expect(200)).body;
    await ctx.http().post(`/v1/devices/${dev(f)}/find/ring`).set(p(f)).send({}).expect(200);
    expect((await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: a.id } })).status).toBe('EXPIRED');
  });
});

describe('lost mode', () => {
  it('turns on without sharing: fixes are accepted, every guardian is told, it is audited, the phone gets a signed command and a signed state', async () => {
    const f = await familyWithDevice(ctx);
    await postFix(f, fix(30, 31)).expect(403); // sharing off, not lost: refused

    const r = (await lost(f, { enabled: true, message: 'Please call my mum', contactPhone: '+201001234567' }).expect(200)).body;
    expect(r.enabled).toBe(true);
    expect(r.command.type).toBe('ENABLE_LOST_MODE');
    expect(new Date(r.until).getTime() - Date.now()).toBeGreaterThan(23 * 3600_000);
    expect(new Date(r.until).getTime() - Date.now()).toBeLessThanOrEqual(24 * 3600_000);

    await postFix(f, fix(30, 31, { reason: 'LOST_MODE' })).expect(200); // lost: accepted
    const s = await status(f);
    expect(s.canLocate).toBe(true);
    expect(s.lostMode).toMatchObject({ message: 'Please call my mum', contactPhone: '+201001234567' });
    expect(s.lastFix.reason).toBe('LOST_MODE');

    expect((await alerts(f, 'LOST_MODE_ON'))).toHaveLength(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'LOST_MODE_ENABLED', entityId: dev(f) } })).toBe(1);

    const st = (await ctx.http().get('/v1/device/lost-mode').set(f.deviceAuth).expect(200)).body;
    expect(st).toMatchObject({ active: true, message: 'Please call my mum', contactPhone: '+201001234567', deviceId: dev(f) });
    expect(st.signature).toBeTruthy();
    // lost mode lets a guardian locate even though sharing is off
    await ctx.http().post(`/v1/devices/${dev(f)}/find/locate`).set(p(f)).expect(200);
  });

  it('turning it off stops fixes again, sends DISABLE_LOST_MODE and tells the guardians', async () => {
    const f = await familyWithDevice(ctx);
    await lost(f, { enabled: true }).expect(200);
    const off = (await lost(f, { enabled: false }).expect(200)).body;
    expect(off.command.type).toBe('DISABLE_LOST_MODE');
    await postFix(f, fix(30, 31)).expect(403);
    expect((await ctx.http().get('/v1/device/lost-mode').set(f.deviceAuth).expect(200)).body).toMatchObject({ active: false, message: null, contactPhone: null });
    expect(await alerts(f, 'LOST_MODE_OFF')).toHaveLength(1);
    expect((await status(f)).lostMode).toBeNull();
  });

  it('always ends on its own after 24 hours, and says so', async () => {
    const f = await familyWithDevice(ctx);
    await lost(f, { enabled: true, message: 'x' }).expect(200);
    await find.expireLostModes(new Date(Date.now() + 23 * 3600_000));
    expect((await status(f)).lostMode).not.toBeNull(); // not yet
    const r = await find.expireLostModes(new Date(Date.now() + 25 * 3600_000));
    expect(r.expired).toBeGreaterThanOrEqual(1);
    expect((await status(f)).lostMode).toBeNull();
    expect(await alerts(f, 'LOST_MODE_ENDED')).toHaveLength(1);
    const cmds = await ctx.prisma.remoteCommand.findMany({ where: { deviceId: dev(f), type: 'DISABLE_LOST_MODE' } });
    expect(cmds.length).toBeGreaterThanOrEqual(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'LOST_MODE_EXPIRED', entityId: dev(f) } })).toBe(1);
  });

  it('renewing keeps the original start time and extends the end', async () => {
    const f = await familyWithDevice(ctx);
    await lost(f, { enabled: true }).expect(200);
    const a = await ctx.prisma.device.findUniqueOrThrow({ where: { id: dev(f) } });
    await new Promise((r) => setTimeout(r, 30));
    await lost(f, { enabled: true, message: 'updated' }).expect(200);
    const b = await ctx.prisma.device.findUniqueOrThrow({ where: { id: dev(f) } });
    expect(b.lostModeSince!.getTime()).toBe(a.lostModeSince!.getTime());
    expect(b.lostModeUntil!.getTime()).toBeGreaterThan(a.lostModeUntil!.getTime());
    expect(b.lostModeMessage).toBe('updated');
  });

  it('validates the message and the contact number', async () => {
    const f = await familyWithDevice(ctx);
    await lost(f, { enabled: true, contactPhone: '0100 123' }).expect(400);
    await lost(f, { enabled: true, message: 'x'.repeat(201) }).expect(400);
    await lost(f, { enabled: 'yes' }).expect(400);
    await lost(f, {}).expect(400);
  });

  it('the device endpoint needs the device token', async () => {
    await ctx.http().get('/v1/device/lost-mode').expect(401);
  });
});

describe('erase FamilyGuard data', () => {
  it('needs an explicit confirm', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post(`/v1/devices/${dev(f)}/erase`).set(p(f)).send({}).expect(400);
    await ctx.http().post(`/v1/devices/${dev(f)}/erase`).set(p(f)).send({ confirm: 'yes' }).expect(400);
    expect(await ctx.prisma.remoteCommand.count({ where: { deviceId: dev(f), type: 'WIPE_DATA' } })).toBe(0);
  });

  it('sends a signed WIPE_DATA command, keeps the pairing until the phone confirms, then unpairs and revokes the tokens', async () => {
    const f = await familyWithDevice(ctx);
    const c = (await ctx.http().post(`/v1/devices/${dev(f)}/erase`).set(p(f)).send({ confirm: true }).expect(200)).body;
    expect(c.type).toBe('WIPE_DATA');
    const row = await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.payload).toEqual({ scope: 'FAMILYGUARD_DATA', unpairAfter: true });
    expect(row.signature).toBeTruthy();
    expect((await ctx.prisma.device.findUniqueOrThrow({ where: { id: dev(f) } })).status).toBe('ACTIVE'); // still paired: it must be able to receive this
    expect((await status(f)).erase).toMatchObject({ command: { type: 'WIPE_DATA' } });
    expect(await alerts(f, 'ERASE_REQUESTED')).toHaveLength(1);

    await report(f, c.id, 'RECEIVED').expect(200);
    await report(f, c.id, 'EXECUTED', { verified: true }).expect(200);
    const d = await ctx.prisma.device.findUniqueOrThrow({ where: { id: dev(f) } });
    expect(d.status).toBe('UNPAIRED');
    expect(d.wipeRequestedAt).toBeNull();
    expect(await ctx.prisma.deviceCredential.count({ where: { deviceId: dev(f), revokedAt: null } })).toBe(0);
    await ctx.http().get('/v1/device/lost-mode').set(f.deviceAuth).expect(401); // the phone's token no longer works
    expect(await alerts(f, 'ERASED')).toHaveLength(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'DEVICE_ERASED', entityId: dev(f) } })).toBe(1);
  });

  it('can be cancelled before the phone starts, and not after', async () => {
    const f = await familyWithDevice(ctx);
    const a = (await ctx.http().post(`/v1/devices/${dev(f)}/erase`).set(p(f)).send({ confirm: true }).expect(200)).body;
    const r = (await ctx.http().delete(`/v1/devices/${dev(f)}/erase`).set(p(f)).expect(200)).body;
    expect(r.cancelled).toBe(1);
    expect((await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: a.id } })).result).toMatchObject({ code: 'CANCELLED_BY_GUARDIAN' });
    expect((await status(f)).erase).toBeNull();
    await report(f, a.id, 'EXECUTED', { verified: true }).expect(409); // cannot be carried out any more
    expect((await ctx.prisma.device.findUniqueOrThrow({ where: { id: dev(f) } })).status).toBe('ACTIVE');

    const b = (await ctx.http().post(`/v1/devices/${dev(f)}/erase`).set(p(f)).send({ confirm: true }).expect(200)).body;
    await report(f, b.id, 'RECEIVED').expect(200); // already started
    await ctx.http().delete(`/v1/devices/${dev(f)}/erase`).set(p(f)).expect(409);
  });

  it('an unanswered request expires after a week and says so', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post(`/v1/devices/${dev(f)}/erase`).set(p(f)).send({ confirm: true }).expect(200);
    await commands.sweep(new Date(Date.now() + 8 * 24 * 3600_000));
    expect(await alerts(f, 'ERASE_EXPIRED')).toHaveLength(1);
    expect((await ctx.prisma.device.findUniqueOrThrow({ where: { id: dev(f) } })).wipeRequestedAt).toBeNull();
    expect((await ctx.prisma.device.findUniqueOrThrow({ where: { id: dev(f) } })).status).toBe('ACTIVE');
  });
});

describe('offline and low-battery alerts say where the phone was', () => {
  const quietFor = async (f: F, minutes: number, battery?: number) => {
    await ctx.prisma.device.update({ where: { id: dev(f) }, data: { lastSeenAt: new Date(Date.now() - minutes * 60_000), ...(battery !== undefined ? { batteryPercent: battery, batteryCharging: false } : {}) } });
    await commands.sweep();
  };
  const offline = async (f: F) => (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId, type: 'DEVICE_DISCONNECTED' } }));

  it('includes the last known place (by safe-zone name) and battery when sharing is on', async () => {
    const f = await familyWithDevice(ctx); await shareOn(f);
    await ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(p(f)).send({ name: 'Home', kind: 'HOME', latitude: 30, longitude: 31, radiusM: 200 }).expect(201);
    await postFix(f, fix(30.0003, 31, { batteryPercent: 4, reason: 'LOW_BATTERY' })).expect(200);
    await quietFor(f, 40, 3);
    const [n] = await offline(f);
    expect(n.body).toMatch(/Last known location: at Home \(\d+ min ago, battery 4%\)\./);
    expect(n.body).toMatch(/probably run out/);
    expect(n.data).toMatchObject({ latitude: 30.0003, longitude: 31 });
  });

  it('shows plain coordinates outside any zone', async () => {
    const f = await familyWithDevice(ctx); await shareOn(f);
    await postFix(f, fix(30.06, 31.25)).expect(200);
    await quietFor(f, 40);
    expect((await offline(f))[0].body).toMatch(/Last known location: 30\.0600, 31\.2500/);
  });

  it('says nothing about location when sharing is off, even if old fixes exist', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.prisma.deviceLocation.create({ data: { deviceId: dev(f), childId: f.child.id, latitude: 30, longitude: 31, capturedAt: new Date() } });
    await quietFor(f, 40);
    const [n] = await offline(f);
    expect(n.body).not.toMatch(/Last known location/);
    expect(n.data).not.toHaveProperty('latitude');
  });

  it('includes the last location in the low-battery alert too', async () => {
    const f = await familyWithDevice(ctx); await shareOn(f);
    await postFix(f, fix(30.06, 31.25)).expect(200);
    await ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({ batteryPercent: 9, batteryCharging: false }).expect(200);
    const [n] = await alerts(f, 'LOW_BATTERY');
    expect(n.body).toMatch(/Last known location: 30\.0600, 31\.2500/);
  });
});
