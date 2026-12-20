import { CommandsService } from '../src/commands/commands.service';
import { RetentionService } from '../src/retention/retention.service';
import { callBlockers, cleanPhone, isUnknown, repeatedUnknown, sameNumber } from '../src/calls/calls-rules';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const p = (f: F) => auth(f.parent.token);
const kindOf = (n: { data: unknown }) => (n.data as { kind?: string } | null)?.kind;
const alerts = async (f: F, kind: string) => (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } })).filter((n) => kindOf(n) === kind);
const settings = (f: F, body: object) => ctx.http().put(`/v1/children/${f.child.id}/call-controls`).set(p(f)).send(body);
const block = (f: F, numbers: object[]) => ctx.http().put(`/v1/children/${f.child.id}/blocked-numbers`).set(p(f)).send({ numbers });
const phoneSays = (f: F, body: object = {}) => ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({ callLogConsent: true, callLogPermission: true, callScreeningHeld: true, ...body });
const send = (f: F, entries: object[]) => ctx.http().post('/v1/device/calls').set(f.deviceAuth).send({ entries });
const view = async (f: F) => (await ctx.http().get(`/v1/children/${f.child.id}/call-controls`).set(p(f)).expect(200)).body;
const call = (n: string, direction = 'INCOMING', minsAgo = 5, name?: string) => ({ phone: n, direction, startedAtMs: Date.now() - minsAgo * 60_000, durationSec: 30, ...(name ? { name } : {}) });

describe('the rules that need no database', () => {
  it('matches the same number however it is written, and never matches short codes', () => {
    expect(sameNumber('+201001234567', '01001234567')).toBe(true);
    expect(sameNumber('+20 100 123 4567', '00201001234567')).toBe(true);
    expect(sameNumber('+201001234567', '+201001234568')).toBe(false);
    expect(sameNumber('123456', '123456')).toBe(false);
    expect(cleanPhone(' +20 (100) 123-4567 ')).toBe('+201001234567');
  });
  it('calls a number unknown only when nothing identifies it', () => {
    const trusted = [{ phone: '+201001234567' }];
    expect(isUnknown(null, '+201112223334', trusted)).toBe(true);
    expect(isUnknown('Mum', '+201112223334', trusted)).toBe(false); // the phone has it saved
    expect(isUnknown(null, '01001234567', trusted)).toBe(false); // the parent approved it
    expect(isUnknown(null, '', trusted)).toBe(false); // hidden numbers are not something to look up
  });
  it('counts repeated incoming calls from one number inside a day, and ignores outgoing ones', () => {
    const now = new Date();
    const at = (m: number) => new Date(now.getTime() - m * 60_000);
    const e = [
      { phone: '+201112223334', name: null, direction: 'MISSED' as const, startedAt: at(10) },
      { phone: '01112223334', name: null, direction: 'INCOMING' as const, startedAt: at(20) },
      { phone: '+201112223334', name: null, direction: 'REJECTED' as const, startedAt: at(30) },
      { phone: '+201112223334', name: null, direction: 'OUTGOING' as const, startedAt: at(40) },
      { phone: '+201999999999', name: null, direction: 'MISSED' as const, startedAt: at(50) },
      { phone: '+201888888888', name: null, direction: 'MISSED' as const, startedAt: at(60 * 30) }, // yesterday
    ];
    expect(repeatedUnknown(e, [], 3, now)).toEqual([{ phone: '+201112223334', count: 3 }]);
    expect(repeatedUnknown(e, [], 4, now)).toEqual([]);
    expect(repeatedUnknown(e, [{ phone: '+201112223334' }], 3, now)).toEqual([]);
  });
  it('says what stops blocking or the log from working', () => {
    const d = { callScreeningHeld: false, callLogConsent: false, callLogPermission: false };
    expect(callBlockers(d, true, 'Ali', true).map((b) => b.code)).toEqual(['SCREENING_NOT_GRANTED', 'LOG_NOT_ALLOWED']);
    expect(callBlockers({ ...d, callScreeningHeld: true, callLogConsent: true }, true, 'Ali', true).map((b) => b.code)).toEqual(['LOG_PERMISSION_MISSING']);
    expect(callBlockers({ callScreeningHeld: true, callLogConsent: true, callLogPermission: true }, true, 'Ali', true)).toEqual([]);
    expect(callBlockers(d, false, 'Ali', false)).toEqual([]);
  });
});

describe('the blocklist and quiet hours', () => {
  it('everything is off by default and the phone gets an empty rule set', async () => {
    const f = await familyWithDevice(ctx);
    const v = await view(f);
    expect(v.blocked).toEqual([]);
    expect(v.settings).toMatchObject({ logEnabled: false, quietEnabled: false, unknownAlertEnabled: false });
    const pol = (await ctx.http().get(`/v1/device/policy`).set(f.deviceAuth).expect(200)).body;
    expect(pol.callControls).toMatchObject({ blockedNumbers: [], logEnabled: false, quiet: { enabled: false } });
  });

  it('a blocklist goes to the phone in the signed policy and as a signed command, and is audited', async () => {
    const f = await familyWithDevice(ctx);
    await block(f, [{ name: 'Spam', phone: '+201112223334' }, { name: 'Spam again', phone: '+201112223334' }, { name: 'Bully', phone: '+201005550000' }]).expect(200);
    expect((await view(f)).blocked.map((b: { phone: string }) => b.phone).sort()).toEqual(['+201005550000', '+201112223334']); // duplicates collapse
    const pending = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body as { id: string; type: string; payload: { policy: { callControls: { blockedNumbers: unknown[] } } }; signature: string }[];
    const c = pending.find((x) => x.type === 'UPDATE_CALL_CONTROLS')!;
    expect(c.signature).toBeTruthy();
    expect(c.payload.policy.callControls.blockedNumbers).toHaveLength(2);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'BLOCKED_NUMBERS_UPDATED', entityId: f.child.id } })).toBe(1);
  });

  it('refuses a number that is not in international format, and anything over the limit', async () => {
    const f = await familyWithDevice(ctx);
    await block(f, [{ name: 'x', phone: '0100123' }]).expect(400);
    await block(f, [{ name: '', phone: '+201112223334' }]).expect(400);
    await block(f, Array.from({ length: 101 }, (_, i) => ({ name: `n${i}`, phone: `+2010000${String(i).padStart(4, '0')}` }))).expect(400);
  });

  it('quiet hours: saved, validated, signed to the phone, and settings left out keep their value', async () => {
    const f = await familyWithDevice(ctx);
    await settings(f, { quietEnabled: true, quietStartMinute: 1260, quietEndMinute: 420, quietTimezone: 'Africa/Addis_Ababa', quietDuringSchool: true }).expect(200);
    await settings(f, { quietStartMinute: 480, quietEndMinute: 480 }).expect(400);
    await settings(f, { quietTimezone: 'Nowhere/Land' }).expect(400);
    await settings(f, { quietDaysMask: 0 }).expect(400);
    await settings(f, { logEnabled: true }).expect(200); // changing one thing does not reset the others
    const v = await view(f);
    expect(v.settings).toMatchObject({ quietEnabled: true, quietStartMinute: 1260, quietEndMinute: 420, quietTimezone: 'Africa/Addis_Ababa', quietDuringSchool: true, logEnabled: true });
    const pol = (await ctx.http().get(`/v1/device/policy`).set(f.deviceAuth).expect(200)).body;
    expect(pol.callControls.quiet).toMatchObject({ enabled: true, startMinute: 1260, endMinute: 420, timezone: 'Africa/Addis_Ababa', duringSchool: true, duringBedtime: false });
    expect(pol.callControls.logEnabled).toBe(true);
  });

  it('warns the parent that blocking does nothing until the child grants call screening', async () => {
    const f = await familyWithDevice(ctx);
    await block(f, [{ name: 'Spam', phone: '+201112223334' }]).expect(200);
    let d = (await view(f)).devices[0];
    expect(d.blockers.map((b: { code: string }) => b.code)).toContain('SCREENING_NOT_GRANTED');
    await phoneSays(f);
    d = (await view(f)).devices[0];
    expect(d.screeningHeld).toBe(true);
    expect(d.blockers).toEqual([]);
  });

  it('another family cannot read or change any of it', async () => {
    const a = await familyWithDevice(ctx);
    const b = await familyWithDevice(ctx);
    await ctx.http().get(`/v1/children/${a.child.id}/call-controls`).set(p(b)).expect(404);
    await ctx.http().put(`/v1/children/${a.child.id}/blocked-numbers`).set(p(b)).send({ numbers: [] }).expect(404);
    await ctx.http().put(`/v1/children/${a.child.id}/call-controls`).set(p(b)).send({ logEnabled: true }).expect(404);
    await ctx.http().get(`/v1/children/${a.child.id}/calls`).set(p(b)).expect(404);
    await ctx.http().delete(`/v1/children/${a.child.id}/calls`).set(p(b)).expect(404);
  });
});

describe('the call log', () => {
  it('is refused while the guardian has it off, and while the child has not allowed it', async () => {
    const f = await familyWithDevice(ctx);
    await phoneSays(f);
    expect((await send(f, [call('+201112223334')]).expect(409)).body.error).toBe('CALL_LOG_OFF');
    await settings(f, { logEnabled: true }).expect(200);
    await phoneSays(f, { callLogConsent: false });
    expect((await send(f, [call('+201112223334')]).expect(409)).body.error).toBe('CHILD_HAS_NOT_ALLOWED');
    expect((await view(f)).devices[0].blockers.map((b: { code: string }) => b.code)).toContain('LOG_NOT_ALLOWED');
  });

  it('stores what the phone reports, once, and shows it newest first with who is unknown', async () => {
    const f = await familyWithDevice(ctx);
    await settings(f, { logEnabled: true }).expect(200);
    await phoneSays(f);
    await ctx.http().put(`/v1/children/${f.child.id}/trusted-contacts`).set(p(f)).send({ enabled: false, contacts: [{ name: 'Dad', phone: '+201001234567' }] }).expect(200);
    const batch = [call('+201001234567', 'OUTGOING', 60), call('+201112223334', 'MISSED', 30), call('+201555000111', 'INCOMING', 10, 'Teacher')];
    const r = (await send(f, batch).expect(200)).body;
    expect(r).toMatchObject({ received: 3, accepted: 3, stored: 3 });
    expect((await send(f, batch).expect(200)).body.stored).toBe(0); // the same calls twice are not stored twice
    const rows = (await ctx.http().get(`/v1/children/${f.child.id}/calls`).set(p(f)).expect(200)).body as { phone: string; unknown: boolean; direction: string }[];
    expect(rows.map((x) => x.phone)).toEqual(['+201555000111', '+201112223334', '+201001234567']);
    expect(rows.map((x) => x.unknown)).toEqual([false, true, false]); // saved on the phone, unknown, approved by the parent
    const missed = (await ctx.http().get(`/v1/children/${f.child.id}/calls?direction=MISSED`).set(p(f)).expect(200)).body;
    expect(missed).toHaveLength(1);
  });

  it('drops entries from the future or older than a month, and rejects nonsense', async () => {
    const f = await familyWithDevice(ctx);
    await settings(f, { logEnabled: true }).expect(200);
    await phoneSays(f);
    const r = (await send(f, [call('+201112223334', 'MISSED', 60 * 24 * 40), { ...call('+201112223335'), startedAtMs: Date.now() + 3_600_000 }, call('+201112223336')]).expect(200)).body;
    expect(r).toMatchObject({ received: 3, accepted: 1, stored: 1 });
    await send(f, [{ ...call('+201112223334'), direction: 'WEIRD' }]).expect(400);
    await send(f, Array.from({ length: 201 }, () => call('+201112223334'))).expect(400);
    await ctx.http().post('/v1/device/calls').set(p(f)).send({ entries: [] }).expect(401); // a parent token is not a phone
  });

  it('a parent can clear it, and it is audited; old entries are removed by the daily retention job', async () => {
    const f = await familyWithDevice(ctx);
    await settings(f, { logEnabled: true }).expect(200);
    await phoneSays(f);
    await send(f, [call('+201112223334', 'MISSED', 60 * 24 * 20)]).expect(200);
    const retention = ctx.app.get(RetentionService);
    await retention.run(new Date(Date.now() + 15 * 86_400_000)); // 15 days on: the 20-day-old call is now 35 days old
    expect(await ctx.prisma.callLogEntry.count({ where: { childId: f.child.id } })).toBe(0);
    await send(f, [call('+201112223335')]).expect(200);
    expect((await ctx.http().delete(`/v1/children/${f.child.id}/calls`).set(p(f)).expect(200)).body.deleted).toBe(1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'CALL_LOG_CLEARED', entityId: f.child.id } })).toBe(1);
  });

  it('when the child switches call sharing off, the parent is told', async () => {
    const f = await familyWithDevice(ctx);
    await phoneSays(f);
    await phoneSays(f, { callLogConsent: false });
    expect(await alerts(f, 'CALL_LOG_OFF')).toHaveLength(1);
  });
});

describe('the unknown-caller alert', () => {
  it('fires once when one unsaved number reaches the threshold, not for approved or saved numbers', async () => {
    const f = await familyWithDevice(ctx);
    await settings(f, { unknownAlertEnabled: true, unknownAlertThreshold: 3 }).expect(400); // it counts from the log, so the log has to be on
    await settings(f, { logEnabled: true, unknownAlertEnabled: true, unknownAlertThreshold: 3 }).expect(200);
    await phoneSays(f);
    await ctx.http().put(`/v1/children/${f.child.id}/trusted-contacts`).set(p(f)).send({ enabled: false, contacts: [{ name: 'Dad', phone: '+201001234567' }] }).expect(200);
    await send(f, [call('+201112223334', 'MISSED', 30), call('+201112223334', 'MISSED', 20)]).expect(200);
    expect(await alerts(f, 'UNKNOWN_CALLER')).toHaveLength(0); // two calls: not yet
    const r = (await send(f, [call('+201112223334', 'INCOMING', 5), call('+201001234567', 'MISSED', 4), call('+201001234567', 'MISSED', 3), call('+201001234567', 'MISSED', 2), call('+201777000111', 'MISSED', 3, 'Teacher'), call('+201777000111', 'MISSED', 2, 'Teacher'), call('+201777000111', 'MISSED', 1, 'Teacher')]).expect(200)).body;
    expect(r.alerted).toBe(1);
    const a = await alerts(f, 'UNKNOWN_CALLER');
    expect(a).toHaveLength(1);
    expect(a[0].body).toContain('+201112223334');
    await send(f, [call('+201112223334', 'MISSED', 1)]).expect(200);
    expect(await alerts(f, 'UNKNOWN_CALLER')).toHaveLength(1); // one alert per number per day
  });
});

describe('the call-me request', () => {
  const callMe = (f: F, body: object = { name: 'Mum', phone: '+201001234567' }) => ctx.http().post(`/v1/devices/${f.device.deviceId}/call-me`).set(p(f)).send(body);

  it('is a signed, one-hour command naming who asked, and it is audited', async () => {
    const f = await familyWithDevice(ctx);
    const c = (await callMe(f, { name: 'Mum', phone: '+201001234567', note: 'Call me when you are home' }).expect(200)).body;
    expect(c.type).toBe('CALL_ME');
    const row = await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.signature).toBeTruthy();
    expect(row.payload).toMatchObject({ name: 'Mum', phone: '+201001234567', note: 'Call me when you are home', requestedBy: expect.any(String) });
    const minutes = (row.expiresAt.getTime() - row.createdAt.getTime()) / 60_000;
    expect(minutes).toBeGreaterThan(59); expect(minutes).toBeLessThanOrEqual(60.1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'CALL_ME_SENT', entityId: f.device.deviceId } })).toBe(1);
  });

  it('needs a real number, is limited per hour, and cannot be sent to another family\'s phone', async () => {
    const f = await familyWithDevice(ctx);
    await callMe(f, { name: 'Mum', phone: 'call me' }).expect(400);
    for (let i = 0; i < 5; i++) await callMe(f, { name: 'Mum', phone: `+20100123456${i}` }).expect(200);
    await callMe(f).expect(429);
    const other = await familyWithDevice(ctx);
    await ctx.http().post(`/v1/devices/${f.device.deviceId}/call-me`).set(p(other)).send({ name: 'Mum', phone: '+201001234567' }).expect(404);
  });

  it('a phone that cannot show it says so, and the parent hears about the failure', async () => {
    const f = await familyWithDevice(ctx);
    const c = (await callMe(f).expect(200)).body;
    const cmds = ctx.app.get(CommandsService);
    expect(cmds).toBeDefined();
    await ctx.http().post(`/v1/device/commands/${c.id}/status`).set(f.deviceAuth).send({ status: 'RECEIVED' }).expect(200);
    await ctx.http().post(`/v1/device/commands/${c.id}/status`).set(f.deviceAuth).send({ status: 'FAILED', result: { verified: false, code: 'UNSUPPORTED_COMMAND' } }).expect(200);
    const n = (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } })).filter((x) => x.type === 'RESTRICTION_FAILED');
    expect(n.some((x) => /call-me request/.test(x.body))).toBe(true);
  });
});
