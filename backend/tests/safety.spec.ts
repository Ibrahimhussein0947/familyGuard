import { SafetyService } from '../src/safety/safety.service';
import { RetentionService } from '../src/retention/retention.service';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx; let safety: SafetyService;
beforeAll(async () => { ctx = await createCtx(); safety = ctx.app.get(SafetyService); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const kindOf = (n: { data: unknown }) => (n.data as { kind?: string } | null)?.kind;
const alerts = async (f: F, kind: string) =>
  (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId, type: 'SAFETY_ALERT' } })).filter((n) => kindOf(n) === kind);
const beat = (f: F, body: Record<string, unknown>) => ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send(body);
const day = (offset = 0) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// ~111 m per 0.001 degrees of latitude
const HOME = { lat: 30.0, lng: 31.0 };
const north = (m: number) => ({ latitude: HOME.lat + m / 111_195, longitude: HOME.lng });
const fix = (m: number, capturedAt = new Date().toISOString(), accuracyM = 10) => ({ ...north(m), capturedAt, accuracyM });
const postFixes = (f: F, fixes: unknown[]) => ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes });

describe('SOS', () => {
  it('the child presses SOS: guardians get a stored alert with the location, can list it and acknowledge it', async () => {
    const f = await familyWithDevice(ctx);
    const r = await ctx.http().post('/v1/device/sos').set(f.deviceAuth).send({ latitude: 30.06, longitude: 31.25, accuracyM: 20, message: 'Come get me' }).expect(200);
    expect(r.body.sent).toBe(true);
    const [n] = await alerts(f, 'SOS');
    expect(n.title).toMatch(/SOS from Ali/);
    expect(n.body).toMatch(/location is attached/);

    const list = (await ctx.http().get(`/v1/children/${f.child.id}/sos`).set(auth(f.parent.token)).expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ latitude: 30.06, longitude: 31.25, message: 'Come get me', acknowledgedAt: null });

    await ctx.http().post(`/v1/sos/${r.body.id}/acknowledge`).set(auth(f.parent.token)).expect(200);
    const after = (await ctx.http().get(`/v1/children/${f.child.id}/sos`).set(auth(f.parent.token)).expect(200)).body;
    expect(after[0].acknowledgedAt).toBeTruthy();
    expect(after[0].acknowledgedBy).toBe(f.parent.userId);
  });

  it('works with no location, does not need location sharing, and a double press within a minute sends once', async () => {
    const f = await familyWithDevice(ctx);
    const a = await ctx.http().post('/v1/device/sos').set(f.deviceAuth).send({}).expect(200);
    const b = await ctx.http().post('/v1/device/sos').set(f.deviceAuth).send({}).expect(200);
    expect(a.body.sent).toBe(true); expect(b.body.sent).toBe(false); expect(b.body.id).toBe(a.body.id);
    expect(await alerts(f, 'SOS')).toHaveLength(1);
    expect((await alerts(f, 'SOS'))[0].body).toMatch(/No location was available/);
  });

  it('rejects half a coordinate and other families cannot read or acknowledge it', async () => {
    const f = await familyWithDevice(ctx); const stranger = await registerParent(ctx);
    await ctx.http().post('/v1/device/sos').set(f.deviceAuth).send({ latitude: 30 }).expect(400);
    const r = await ctx.http().post('/v1/device/sos').set(f.deviceAuth).send({}).expect(200);
    await ctx.http().get(`/v1/children/${f.child.id}/sos`).set(auth(stranger.token)).expect(404);
    await ctx.http().post(`/v1/sos/${r.body.id}/acknowledge`).set(auth(stranger.token)).expect(404);
    await ctx.http().post('/v1/device/sos').send({}).expect(401);
  });
});

describe('safe zones', () => {
  const zone = { name: 'Home', kind: 'HOME', latitude: HOME.lat, longitude: HOME.lng, radiusM: 200 };

  it('a guardian creates and deletes zones; the list says zones only work while location sharing is on', async () => {
    const f = await familyWithDevice(ctx); const stranger = await registerParent(ctx);
    const z = (await ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).send(zone).expect(201)).body;
    const list = (await ctx.http().get(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).expect(200)).body;
    expect(list.locationSharingEnabled).toBe(false);
    expect(list.zones).toHaveLength(1);
    await ctx.http().delete(`/v1/safe-zones/${z.id}`).set(auth(stranger.token)).expect(404); // not theirs: indistinguishable from "does not exist"
    await ctx.http().delete('/v1/safe-zones/00000000-0000-4000-8000-000000000000').set(auth(f.parent.token)).expect(404);
    await ctx.http().delete(`/v1/safe-zones/${z.id}`).set(auth(f.parent.token)).expect(200);
    expect((await ctx.http().get(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).expect(200)).body.zones).toHaveLength(0);
  });

  it('validates the zone', async () => {
    const f = await familyWithDevice(ctx);
    const post = (b: object) => ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).send(b);
    await post({ ...zone, radiusM: 10 }).expect(400);
    await post({ ...zone, radiusM: 50_000 }).expect(400);
    await post({ ...zone, latitude: 123 }).expect(400);
    await post({ ...zone, name: '' }).expect(400);
    await post({ ...zone, kind: 'MOON' }).expect(400);
  });

  it('first fix only records state; leaving and arriving each raise one alert; edge jitter stays quiet', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    await ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).send(zone).expect(201);
    const t = (min: number) => new Date(Date.now() - 60_000 + min * 1000).toISOString();

    await postFixes(f, [fix(50, t(0))]).expect(200); // already at home when the zone was made
    expect(await alerts(f, 'ZONE_ENTER')).toHaveLength(0);
    expect(await alerts(f, 'ZONE_EXIT')).toHaveLength(0);

    await postFixes(f, [fix(220, t(1))]).expect(200); // 1.1 x radius: still "home" (hysteresis)
    expect(await alerts(f, 'ZONE_EXIT')).toHaveLength(0);

    await postFixes(f, [fix(400, t(2))]).expect(200);
    const exit = await alerts(f, 'ZONE_EXIT');
    expect(exit).toHaveLength(1);
    expect(exit[0].title).toBe('Ali left Home');

    await postFixes(f, [fix(500, t(3))]).expect(200); // still outside: no repeat
    expect(await alerts(f, 'ZONE_EXIT')).toHaveLength(1);

    await postFixes(f, [fix(100, t(4))]).expect(200);
    const enter = await alerts(f, 'ZONE_ENTER');
    expect(enter).toHaveLength(1);
    expect(enter[0].title).toBe('Ali arrived at Home');
  });

  it('a batch after being offline settles on the final state with one alert, and vague fixes are ignored', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    await ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).send(zone).expect(201);
    const t = (s: number) => new Date(Date.now() - 600_000 + s * 1000).toISOString();
    await postFixes(f, [fix(10, t(0))]).expect(200);
    // out, back in, out again, plus a wildly inaccurate "inside" fix at the end that must not count
    await postFixes(f, [fix(600, t(10)), fix(20, t(20)), fix(700, t(30)), fix(5, t(40), 5000)]).expect(200);
    expect(await alerts(f, 'ZONE_EXIT')).toHaveLength(1);
    expect(await alerts(f, 'ZONE_ENTER')).toHaveLength(0);
  });
});

describe('safety signals', () => {
  const app = (packageName: string, label: string, extra: object = {}) => ({ packageName, label, ...extra });
  const sync = (f: F, apps: object[]) => ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps }).expect(200);
  const signals = async (f: F) => (await ctx.http().get(`/v1/children/${f.child.id}/safety-signals`).set(auth(f.parent.token)).expect(200)).body;

  it('the first app sync is a baseline; a later new app is flagged once, system apps are not', async () => {
    const f = await familyWithDevice(ctx);
    await sync(f, [app('com.school.app', 'School', { categoryKey: 'education' })]);
    expect(await signals(f)).toHaveLength(0);

    await sync(f, [app('com.school.app', 'School'), app('com.unknown.chat', 'ChatX'), app('com.android.vendor', 'Vendor', { isSystem: true })]);
    const s = await signals(f);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ kind: 'NEW_APP', packageName: 'com.unknown.chat' });
    expect(s[0].detail).toMatch(/could not tell what kind/);
    const [n] = await alerts(f, 'NEW_APP');
    expect(n.title).toMatch(/New app on Ali's phone/);

    await sync(f, [app('com.school.app', 'School'), app('com.unknown.chat', 'ChatX')]); // same apps again: nothing new
    expect(await signals(f)).toHaveLength(1);
    expect(await alerts(f, 'NEW_APP')).toHaveLength(1);
  });

  it('a parent can dismiss a signal; it leaves the default list but stays in the full one; strangers cannot', async () => {
    const f = await familyWithDevice(ctx); const stranger = await registerParent(ctx);
    await sync(f, [app('com.a.a', 'A')]); await sync(f, [app('com.a.a', 'A'), app('com.b.b', 'B')]);
    const [s] = await signals(f);
    await ctx.http().post(`/v1/safety-signals/${s.id}/dismiss`).set(auth(stranger.token)).expect(404);
    await ctx.http().post(`/v1/safety-signals/${s.id}/dismiss`).set(auth(f.parent.token)).expect(200);
    expect(await signals(f)).toHaveLength(0);
    const all = (await ctx.http().get(`/v1/children/${f.child.id}/safety-signals?includeDismissed=true`).set(auth(f.parent.token)).expect(200)).body;
    expect(all).toHaveLength(1);
    expect(all[0].dismissedAt).toBeTruthy();
  });

  it('flags a day far above the child\'s own normal, once, and stays quiet for a normal day', async () => {
    const f = await familyWithDevice(ctx);
    const usage = (entries: object[]) => ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries }).expect(200);
    const hours = (h: number) => h * 3600_000;
    await usage([4, 3, 2, 1].map((d) => ({ date: day(-d), packageName: 'com.video.app', foregroundMs: hours(1), launchCount: 3 })));
    await usage([{ date: day(), packageName: 'com.video.app', foregroundMs: hours(1.5), launchCount: 3 }]);
    expect(await signals(f)).toHaveLength(0);

    await usage([{ date: day(), packageName: 'com.video.app', foregroundMs: hours(5), launchCount: 9 }]);
    const s = await signals(f);
    expect(s).toHaveLength(1);
    expect(s[0].kind).toBe('HEAVY_USAGE');
    expect(s[0].detail).toContain(day());
    await usage([{ date: day(), packageName: 'com.video.app', foregroundMs: hours(6), launchCount: 9 }]); // later upload the same day: no second alert
    expect(await signals(f)).toHaveLength(1);
  });

  it('too little history means no usage alert', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries: [{ date: day(), packageName: 'com.x.y', foregroundMs: 9 * 3600_000, launchCount: 1 }] }).expect(200);
    expect(await signals(f)).toHaveLength(0);
  });
});

describe('battery and back-online alerts', () => {
  const listed = async (f: F) => (await ctx.http().get(`/v1/children/${f.child.id}/devices`).set(auth(f.parent.token)).expect(200)).body[0];

  it('alerts once when the battery is low and not charging, re-arms after it recovers, never while charging', async () => {
    const f = await familyWithDevice(ctx);
    await beat(f, { batteryPercent: 80, batteryCharging: false }).expect(200);
    expect(await alerts(f, 'LOW_BATTERY')).toHaveLength(0);
    expect(await listed(f)).toMatchObject({ batteryPercent: 80, batteryCharging: false });

    await beat(f, { batteryPercent: 12, batteryCharging: false }).expect(200);
    await beat(f, { batteryPercent: 10, batteryCharging: false }).expect(200);
    expect(await alerts(f, 'LOW_BATTERY')).toHaveLength(1);
    expect((await alerts(f, 'LOW_BATTERY'))[0].body).toMatch(/12%/);

    await beat(f, { batteryPercent: 20, batteryCharging: false }).expect(200); // hovering: still the same episode
    await beat(f, { batteryPercent: 14, batteryCharging: false }).expect(200);
    expect(await alerts(f, 'LOW_BATTERY')).toHaveLength(1);

    await beat(f, { batteryPercent: 60, batteryCharging: true }).expect(200); // recovered
    await beat(f, { batteryPercent: 9, batteryCharging: true }).expect(200); // low but charging: no alert
    expect(await alerts(f, 'LOW_BATTERY')).toHaveLength(1);
    await beat(f, { batteryPercent: 9, batteryCharging: false }).expect(200);
    expect(await alerts(f, 'LOW_BATTERY')).toHaveLength(2);
  });

  it('rejects impossible battery values', async () => {
    const f = await familyWithDevice(ctx);
    await beat(f, { batteryPercent: 150 }).expect(400);
    await beat(f, { batteryPercent: -1 }).expect(400);
    await beat(f, { batteryPercent: 'full' }).expect(400);
  });

  it('says the phone is back online only if the family was told it went offline', async () => {
    const f = await familyWithDevice(ctx);
    await beat(f, {}).expect(200);
    const long = new Date(Date.now() - 3 * 3600_000);
    await ctx.prisma.device.update({ where: { id: f.device.deviceId }, data: { lastSeenAt: long } });
    await beat(f, {}).expect(200); // was quiet but nobody was told: no "back online"
    expect(await alerts(f, 'BACK_ONLINE')).toHaveLength(0);

    await ctx.prisma.device.update({ where: { id: f.device.deviceId }, data: { lastSeenAt: long } });
    await ctx.prisma.notification.create({
      data: { userId: f.parent.userId, type: 'DEVICE_DISCONNECTED', title: 'Device offline', body: 'x', data: { deviceId: f.device.deviceId } },
    });
    await beat(f, {}).expect(200);
    expect(await alerts(f, 'BACK_ONLINE')).toHaveLength(1);
  });
});

describe('removal protection: escalating reminders', () => {
  it('keeps reminding at 15 min, 1 h and 4 h while protection is off, then stops; restoring it says so', async () => {
    const f = await familyWithDevice(ctx);
    const reminders = () => alerts(f, 'PROTECTION_STILL_OFF');
    await beat(f, { removalProtection: 'LOCKED' }).expect(200);
    await beat(f, { removalProtection: 'NONE' }).expect(200);
    expect(await alerts(f, 'PROTECTION_LOST')).toHaveLength(0); // the original instant alert is a RESTRICTION_FAILED notification
    const lost = (await ctx.prisma.device.findUniqueOrThrow({ where: { id: f.device.deviceId } })).protectionLostAt!;
    const at = (min: number) => new Date(lost.getTime() + min * 60_000);

    await safety.sweep(at(5)); expect(await reminders()).toHaveLength(0);
    await safety.sweep(at(16)); expect(await reminders()).toHaveLength(1);
    await safety.sweep(at(17)); expect(await reminders()).toHaveLength(1); // not twice
    await safety.sweep(at(61)); expect(await reminders()).toHaveLength(2);
    await safety.sweep(at(241)); expect(await reminders()).toHaveLength(3);
    await safety.sweep(at(2000)); expect(await reminders()).toHaveLength(3); // capped
    expect((await reminders()).map((n) => (n.data as { reminder: number }).reminder).sort()).toEqual([1, 2, 3]);

    await beat(f, { removalProtection: 'LOCKED' }).expect(200);
    expect(await alerts(f, 'PROTECTION_RESTORED')).toHaveLength(1);
    const row = await ctx.prisma.device.findUniqueOrThrow({ where: { id: f.device.deviceId } });
    expect(row.protectionLostAt).toBeNull();
    expect(row.protectionAlertCount).toBe(0);
  });

  it('a phone that never had protection is not nagged', async () => {
    const f = await familyWithDevice(ctx);
    await beat(f, { removalProtection: 'NONE' }).expect(200);
    await safety.sweep(new Date(Date.now() + 10 * 3600_000));
    expect(await alerts(f, 'PROTECTION_STILL_OFF')).toHaveLength(0);
  });
});

describe('browsing summary (domain level only)', () => {
  const web = (f: F, entries: object[]) => ctx.http().post('/v1/device/web-usage').set(f.deviceAuth).send({ entries });

  it('stores domains with a category, merges repeats, and summarises by category and domain', async () => {
    const f = await familyWithDevice(ctx);
    await web(f, [
      { date: day(), domain: 'youtube.com', category: 'video', visits: 12 },
      { date: day(), domain: 'wikipedia.org', category: 'education', visits: 5 },
      { date: day(-1), domain: 'youtube.com', category: 'video', visits: 8 },
    ]).expect(200);
    await web(f, [{ date: day(), domain: 'youtube.com', category: 'video', visits: 20 }]).expect(200); // only grows
    await web(f, [{ date: day(), domain: 'youtube.com', category: 'video', visits: 3 }]).expect(200);

    const s = (await ctx.http().get(`/v1/children/${f.child.id}/web-summary?from=${day(-6)}&to=${day()}`).set(auth(f.parent.token)).expect(200)).body;
    expect(s.totalVisits).toBe(33);
    expect(s.byCategory[0]).toEqual({ category: 'video', visits: 28 });
    expect(s.topDomains[0]).toEqual({ domain: 'youtube.com', category: 'video', visits: 28 });
    expect(s.note).toMatch(/never records full addresses/);
  });

  it('refuses anything that is not a bare domain: no paths, queries, schemes or page titles', async () => {
    const f = await familyWithDevice(ctx);
    for (const domain of ['example.com/private/page', 'https://example.com', 'example.com?q=secret', 'Example.COM', 'localhost', 'my page title']) {
      await web(f, [{ date: day(), domain, category: 'other', visits: 1 }]).expect(400);
    }
    await web(f, [{ date: day(), domain: 'ok.com', category: 'Bad Category!', visits: 1 }]).expect(400);
    await web(f, [{ date: day(1000), domain: 'ok.com', category: 'other', visits: 1 }]).expect(400);
  });

  it('is private to the family and bounds the range', async () => {
    const f = await familyWithDevice(ctx); const stranger = await registerParent(ctx);
    await ctx.http().get(`/v1/children/${f.child.id}/web-summary?from=${day(-1)}&to=${day()}`).set(auth(stranger.token)).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/web-summary?from=${day(-90)}&to=${day()}`).set(auth(f.parent.token)).expect(400);
    await ctx.http().get(`/v1/children/${f.child.id}/web-summary?from=nope&to=${day()}`).set(auth(f.parent.token)).expect(400);
  });
});

describe('trusted contacts mode', () => {
  const put = (f: F, body: object) => ctx.http().put(`/v1/children/${f.child.id}/trusted-contacts`).set(auth(f.parent.token)).send(body);

  it('is off by default; cannot be switched on with nobody on the list', async () => {
    const f = await familyWithDevice(ctx);
    const cur = (await ctx.http().get(`/v1/children/${f.child.id}/trusted-contacts`).set(auth(f.parent.token)).expect(200)).body;
    expect(cur).toEqual({ enabled: false, contacts: [] });
    const r = await put(f, { enabled: true, contacts: [] }).expect(400);
    expect(r.body.message).toMatch(/at least one trusted contact/);
  });

  it('saves the list, de-duplicates numbers, sends a signed command, and the phone sees it in its policy', async () => {
    const f = await familyWithDevice(ctx);
    const r = await put(f, { enabled: true, contacts: [{ name: 'Mum', phone: '+201001234567' }, { name: 'Mum again', phone: '+201001234567' }, { name: 'Nana', phone: '+442071838750' }] }).expect(200);
    expect(r.body.commands).toHaveLength(1);
    expect(r.body.commands[0].type).toBe('UPDATE_TRUSTED_CONTACTS');

    const pol = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(pol.trustedContactsOnly).toBe(true);
    expect(pol.trustedContacts).toEqual([{ name: 'Mum again', phone: '+201001234567' }, { name: 'Nana', phone: '+442071838750' }]);
    expect(pol.signature).toBeTruthy();

    const cur = (await ctx.http().get(`/v1/children/${f.child.id}/trusted-contacts`).set(auth(f.parent.token)).expect(200)).body;
    expect(cur.enabled).toBe(true); expect(cur.contacts).toHaveLength(2);

    await put(f, { enabled: false, contacts: [] }).expect(200);
    const off = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(off.trustedContactsOnly).toBe(false); expect(off.trustedContacts).toEqual([]);
  });

  it('only accepts international phone numbers and is private to the family', async () => {
    const f = await familyWithDevice(ctx); const stranger = await registerParent(ctx);
    for (const phone of ['0100 123 4567', '01001234567', '+0123456', '+12', 'mum', '+2010012345678901']) {
      await put(f, { enabled: false, contacts: [{ name: 'X', phone }] }).expect(400);
    }
    await ctx.http().put(`/v1/children/${f.child.id}/trusted-contacts`).set(auth(stranger.token)).send({ enabled: false, contacts: [] }).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/trusted-contacts`).set(auth(stranger.token)).expect(404);
  });
});

describe('retention of the new data', () => {
  it('deletes old browsing rows and old SOS / safety signals, keeps recent ones', async () => {
    const f = await familyWithDevice(ctx);
    const old = new Date(Date.now() - 400 * 86_400_000);
    await ctx.prisma.webDomainUsage.createMany({ data: [
      { deviceId: f.device.deviceId, childId: f.child.id, usageDate: old, domain: 'old.com', category: 'other', visits: 1 },
      { deviceId: f.device.deviceId, childId: f.child.id, usageDate: new Date(), domain: 'new.com', category: 'other', visits: 1 },
    ] });
    await ctx.prisma.sosAlert.create({ data: { childId: f.child.id, deviceId: f.device.deviceId, createdAt: old } });
    await ctx.prisma.sosAlert.create({ data: { childId: f.child.id, deviceId: f.device.deviceId } });
    await ctx.prisma.safetySignal.create({ data: { childId: f.child.id, kind: 'NEW_APP', title: 'old', detail: 'old', createdAt: old } });
    await ctx.app.get(RetentionService).run();
    expect((await ctx.prisma.webDomainUsage.findMany({ where: { childId: f.child.id } })).map((r) => r.domain)).toEqual(['new.com']);
    expect(await ctx.prisma.sosAlert.count({ where: { childId: f.child.id } })).toBe(1);
    expect(await ctx.prisma.safetySignal.count({ where: { childId: f.child.id } })).toBe(0);
  });
});
