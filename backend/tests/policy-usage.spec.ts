import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

const today = () => new Date().toISOString().slice(0, 10);

describe('limits, schedules, website rules', () => {
  it('sets limits and pushes a signed policy command; the device policy matches', async () => {
    const f = await familyWithDevice(ctx);
    const r = await ctx.http().put(`/v1/children/${f.child.id}/limits`).set(auth(f.parent.token)).send({
      limits: [
        { scope: 'DEVICE', weekdayMinutes: 180, weekendMinutes: 240 },
        { scope: 'CATEGORY', categoryKey: 'social', weekdayMinutes: 45, weekendMinutes: 60 },
        { scope: 'APP', packageName: 'com.roblox.client', weekdayMinutes: 30, weekendMinutes: 30 },
      ],
    }).expect(200);
    expect(r.body.commands[0].type).toBe('UPDATE_SCREEN_TIME_LIMIT');
    const pol = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(pol.limits).toHaveLength(3);
    expect(pol.signature).toBeTruthy();
  });

  it('rejects invalid limits (range, scope/target mismatch, unknown category)', async () => {
    const f = await familyWithDevice(ctx);
    const put = (limits: unknown[]) => ctx.http().put(`/v1/children/${f.child.id}/limits`).set(auth(f.parent.token)).send({ limits });
    await put([{ scope: 'DEVICE', weekdayMinutes: 2000, weekendMinutes: 10 }]).expect(400);
    await put([{ scope: 'APP', weekdayMinutes: 10, weekendMinutes: 10 }]).expect(400);
    await put([{ scope: 'CATEGORY', categoryKey: 'nope', weekdayMinutes: 10, weekendMinutes: 10 }]).expect(400);
    await put([{ scope: 'DEVICE', packageName: 'com.x.y', weekdayMinutes: 10, weekendMinutes: 10 }]).expect(400);
  });

  it('stores overnight bedtime and rejects a zero-length schedule', async () => {
    const f = await familyWithDevice(ctx);
    const put = (schedules: unknown[]) => ctx.http().put(`/v1/children/${f.child.id}/schedules`).set(auth(f.parent.token)).send({ schedules });
    await put([{ type: 'BEDTIME', daysMask: 127, startMinute: 1290, endMinute: 360, timezone: 'Africa/Cairo' }]).expect(200);
    await put([{ type: 'BEDTIME', daysMask: 127, startMinute: 600, endMinute: 600, timezone: 'UTC' }]).expect(400);
    await put([{ type: 'BEDTIME', daysMask: 127, startMinute: 10, endMinute: 20, timezone: 'Mars/Base' }]).expect(400);
    await put([{ type: 'BEDTIME', daysMask: 0, startMinute: 10, endMinute: 20, timezone: 'UTC' }]).expect(400);
  });

  it('accepts bare domains only', async () => {
    const f = await familyWithDevice(ctx);
    const put = (rules: unknown[]) => ctx.http().put(`/v1/children/${f.child.id}/websites`).set(auth(f.parent.token)).send({ rules });
    await put([{ mode: 'BLOCK', domain: 'example-games.com' }, { mode: 'ALLOW', domain: 'khanacademy.org' }]).expect(200);
    await put([{ mode: 'BLOCK', domain: 'https://bad.com/path' }]).expect(400);
    await put([{ mode: 'BLOCK', domain: 'UPPER.com' }]).expect(400);
  });

  it('a block made before any device exists applies when a device pairs later', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().delete(`/v1/devices/${f.device.deviceId}`).set(auth(f.parent.token)).expect(200);
    const r = await ctx.http().post(`/v1/children/${f.child.id}/apps/block`).set(auth(f.parent.token)).send({ packageName: 'com.zhiliaoapp.musically' }).expect(200);
    expect(r.body.commands).toHaveLength(0);
    expect(r.body.note).toMatch(/No active device/);
    const pair = (await ctx.http().post(`/v1/children/${f.child.id}/pairings`).set(auth(f.parent.token)).send({ guardianConsent: true, policyVersion: '1' }).expect(201)).body;
    const d = (await ctx.http().post('/v1/device/pair').send({ code: pair.code, deviceName: 'New', consent: { accepted: true, policyVersion: '1' } }).expect(200)).body;
    await ctx.http().post('/v1/device/controls/allow').set(auth(d.accessToken)).expect(200);
    const pol = (await ctx.http().get('/v1/device/policy').set(auth(d.accessToken)).expect(200)).body;
    expect(pol.blockedApps.map((a: { packageName: string }) => a.packageName)).toContain('com.zhiliaoapp.musically');
  });
});

describe('usage ingestion and reports', () => {
  it('upserts idempotently, keeps the larger value, and merges duplicates in one batch', async () => {
    const f = await familyWithDevice(ctx);
    const send = (entries: unknown[]) => ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries });
    const e = (ms: number) => ({ date: today(), packageName: 'com.google.android.youtube', foregroundMs: ms, launchCount: 2 });
    await send([e(1000), e(5000)]).expect(200);
    await send([e(3000)]).expect(200); // older/smaller total arrives late: ignored
    await send([e(5000)]).expect(200);
    const rows = await ctx.prisma.applicationUsage.findMany({ where: { deviceId: f.device.deviceId } });
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].foregroundMs)).toBe(5000);
    const d = await ctx.prisma.device.findUniqueOrThrow({ where: { id: f.device.deviceId } });
    expect(d.lastSyncAt).not.toBeNull();
  });

  it('rejects bad usage (negative, over 24 h, future date, malformed package, empty, too large)', async () => {
    const f = await familyWithDevice(ctx);
    const send = (entries: unknown[]) => ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries });
    const ok = { date: today(), packageName: 'com.a.b', foregroundMs: 1, launchCount: 0 };
    await send([{ ...ok, foregroundMs: -1 }]).expect(400);
    await send([{ ...ok, foregroundMs: 90_000_000 }]).expect(400);
    await send([{ ...ok, date: '2999-01-01' }]).expect(400);
    await send([{ ...ok, packageName: "x'; DROP TABLE users;--" }]).expect(400);
    await send([]).expect(400);
    await send(Array.from({ length: 501 }, (_, i) => ({ ...ok, packageName: `com.a.p${i}` }))).expect(400);
  });

  it('usage summary and daily report reflect what the device uploaded, including limit violations', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [
      { packageName: 'com.roblox.client', label: 'Roblox', categoryKey: 'games' },
      { packageName: 'com.google.android.youtube', label: 'YouTube', categoryKey: 'video' },
    ] }).expect(200);
    await ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries: [
      { date: today(), packageName: 'com.roblox.client', foregroundMs: 40 * 60_000, launchCount: 4 },
      { date: today(), packageName: 'com.google.android.youtube', foregroundMs: 20 * 60_000, launchCount: 2 },
    ] }).expect(200);
    await ctx.http().put(`/v1/children/${f.child.id}/limits`).set(auth(f.parent.token)).send({ limits: [
      { scope: 'APP', packageName: 'com.roblox.client', weekdayMinutes: 30, weekendMinutes: 30 },
    ] }).expect(200);

    const sum = (await ctx.http().get(`/v1/children/${f.child.id}/usage?from=${today()}&to=${today()}`).set(auth(f.parent.token)).expect(200)).body;
    expect(sum.days[0].totalMs).toBe(60 * 60_000);
    expect(sum.apps[0]).toMatchObject({ packageName: 'com.roblox.client', label: 'Roblox', category: 'games' });

    const rep = (await ctx.http().get(`/v1/children/${f.child.id}/reports/daily?date=${today()}`).set(auth(f.parent.token)).expect(200)).body;
    expect(rep.totalMs).toBe(60 * 60_000);
    expect(rep.topApp.label).toBe('Roblox');
    expect(rep.limitViolations).toEqual([{ scope: 'APP', target: 'com.roblox.client', limitMinutes: 30, usedMinutes: 40 }]);
    expect(await ctx.prisma.dailyReport.count({ where: { childId: f.child.id } })).toBe(1);
  });

  it('limits the queried range', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().get(`/v1/children/${f.child.id}/usage?from=2020-01-01&to=2026-01-01`).set(auth(f.parent.token)).expect(400);
    await ctx.http().get(`/v1/children/${f.child.id}/usage?from=bad&to=2026-01-01`).set(auth(f.parent.token)).expect(400);
  });

  it('apps no longer on the device are marked uninstalled', async () => {
    const f = await familyWithDevice(ctx);
    const send = (apps: unknown[]) => ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps }).expect(200);
    await send([{ packageName: 'com.a.one', label: 'One' }, { packageName: 'com.a.two', label: 'Two' }]);
    await send([{ packageName: 'com.a.one', label: 'One' }]);
    const list = (await ctx.http().get(`/v1/children/${f.child.id}/apps`).set(auth(f.parent.token)).expect(200)).body;
    expect(list.map((a: { packageName: string }) => a.packageName)).toEqual(['com.a.one']);
  });
});

describe('additional time requests', () => {
  it('child asks, parent approves, a grant and a command are created', async () => {
    const f = await familyWithDevice(ctx);
    const req = (await ctx.http().post('/v1/device/time-requests').set(f.deviceAuth).send({ requestedMinutes: 30, reason: 'Project video' }).expect(201)).body;
    const n = (await ctx.http().get('/v1/notifications?unread=true').set(auth(f.parent.token)).expect(200)).body;
    expect(n.some((x: { type: string }) => x.type === 'TIME_REQUEST')).toBe(true);
    await ctx.http().post('/v1/device/time-requests').set(f.deviceAuth).send({ requestedMinutes: 10 }).expect(409); // one at a time

    const d = (await ctx.http().post(`/v1/time-requests/${req.id}/decision`).set(auth(f.parent.token)).send({ approve: true, grantedMinutes: 15 }).expect(200)).body;
    expect(d).toMatchObject({ status: 'APPROVED', grantedMinutes: 15 });
    expect(d.command.type).toBe('UPDATE_SCREEN_TIME_LIMIT');
    const pol = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(pol.extraMinutesToday).toBe(15);
    expect(pol.latestTimeRequest).toMatchObject({ status: 'APPROVED', grantedMinutes: 15 });
    await ctx.http().post(`/v1/time-requests/${req.id}/decision`).set(auth(f.parent.token)).send({ approve: false }).expect(409); // already decided
  });

  it('decline grants nothing; only a guardian of that family can decide', async () => {
    const f = await familyWithDevice(ctx);
    const other = await familyWithDevice(ctx);
    const req = (await ctx.http().post('/v1/device/time-requests').set(f.deviceAuth).send({ requestedMinutes: 60 }).expect(201)).body;
    await ctx.http().post(`/v1/time-requests/${req.id}/decision`).set(auth(other.parent.token)).send({ approve: true }).expect(404);
    await ctx.http().post(`/v1/time-requests/${req.id}/decision`).set(auth(f.parent.token)).send({ approve: false }).expect(200);
    expect(await ctx.prisma.timeGrant.count({ where: { childId: f.child.id } })).toBe(0);
  });

  it('validates the requested duration', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/time-requests').set(f.deviceAuth).send({ requestedMinutes: 0 }).expect(400);
    await ctx.http().post('/v1/device/time-requests').set(f.deviceAuth).send({ requestedMinutes: 9999 }).expect(400);
  });
});
