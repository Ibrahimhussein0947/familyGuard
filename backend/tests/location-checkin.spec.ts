import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { checkinText, LocationCheckinService, localMinuteOfDay } from '../src/location/location-checkin.service';

let ctx: Ctx;
let job: LocationCheckinService;
beforeAll(async () => { ctx = await createCtx(); job = ctx.app.get(LocationCheckinService); });
afterAll(async () => { await destroyCtx(ctx); });

const sharing = async (f: Awaited<ReturnType<typeof familyWithDevice>>) =>
  ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
const fixAt = (f: Awaited<ReturnType<typeof familyWithDevice>>, lat: number, lng: number, t: Date, battery = 80) =>
  ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [{ latitude: lat, longitude: lng, capturedAt: t.toISOString(), batteryPercent: battery }] }).expect(200);
const setCheckins = (f: Awaited<ReturnType<typeof familyWithDevice>>, body: object) =>
  ctx.http().put(`/v1/children/${f.child.id}/location/checkins`).set(auth(f.parent.token)).send(body);
const mine = (f: Awaited<ReturnType<typeof familyWithDevice>>, userId = f.parent.userId) =>
  ctx.prisma.notification.findMany({ where: { userId, type: 'SAFETY_ALERT' } }).then((l) => l.filter((n) => (n.data as { kind?: string } | null)?.kind === 'LOCATION_CHECKIN'));

describe('choosing the schedule', () => {
  it('is off by default and cannot be turned on while location sharing is off', async () => {
    const f = await familyWithDevice(ctx);
    const r = await ctx.http().get(`/v1/children/${f.child.id}/location/checkins`).set(auth(f.parent.token)).expect(200);
    expect(r.body).toMatchObject({ sharingEnabled: false, minutes: null, fromMinute: 420, toMinute: 1260 });
    const bad = await setCheckins(f, { minutes: 120 }).expect(400);
    expect(bad.body.message).toMatch(/location sharing first/i);
  });

  it('accepts only the offered frequencies and a start before the end', async () => {
    const f = await familyWithDevice(ctx);
    await sharing(f);
    await setCheckins(f, { minutes: 45 }).expect(400);
    await setCheckins(f, { minutes: 120, fromMinute: 900, toMinute: 600 }).expect(400);
    const ok = await setCheckins(f, { minutes: 120, fromMinute: 480, toMinute: 1200 }).expect(200);
    expect(ok.body).toMatchObject({ minutes: 120, fromMinute: 480, toMinute: 1200 });
    const off = await setCheckins(f, { minutes: null }).expect(200);
    expect(off.body.minutes).toBeNull();
  });

  it('turning sharing off ends the schedule, and a stranger cannot read or change it', async () => {
    const f = await familyWithDevice(ctx);
    await sharing(f);
    await setCheckins(f, { minutes: 60 }).expect(200);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: false }).expect(200);
    expect((await ctx.http().get(`/v1/children/${f.child.id}/location/checkins`).set(auth(f.parent.token)).expect(200)).body.minutes).toBeNull();
    const stranger = await registerParent(ctx);
    await ctx.http().get(`/v1/children/${f.child.id}/location/checkins`).set(auth(stranger.token)).expect(404);
    await setCheckins({ ...f, parent: stranger } as typeof f, { minutes: null }).expect(404);
  });
});

describe('the check-in notification', () => {
  const NOON = new Date('2026-03-05T12:00:00Z');

  it('tells the family where the phone is, by place name, never with coordinates', async () => {
    const f = await familyWithDevice(ctx);
    await sharing(f);
    await ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).send({ name: 'School', kind: 'SCHOOL', latitude: 30.05, longitude: 31.24, radiusM: 200 }).expect(201);
    await fixAt(f, 30.0502, 31.2401, new Date(NOON.getTime() - 5 * 60_000), 64);
    await setCheckins(f, { minutes: 60 }).expect(200);

    const r = await job.run(NOON);
    expect(r.sent).toBeGreaterThanOrEqual(1);
    const [n] = await mine(f);
    expect(n.title).toBe('Ali is at School');
    expect(n.body).toContain('Updated 5 min ago');
    expect(n.body).toContain('battery 64%');
    expect(`${n.title} ${n.body}`).not.toMatch(/30\.05|31\.24/);
    expect(n.data).toMatchObject({ kind: 'LOCATION_CHECKIN', childId: f.child.id, deviceId: f.device.deviceId });
  });

  it('says "away from your saved places" outside every zone', async () => {
    const f = await familyWithDevice(ctx);
    await sharing(f);
    await ctx.http().post(`/v1/children/${f.child.id}/safe-zones`).set(auth(f.parent.token)).send({ name: 'Home', kind: 'HOME', latitude: 30.05, longitude: 31.24, radiusM: 150 }).expect(201);
    await fixAt(f, 30.1, 31.3, new Date(NOON.getTime() - 3 * 60_000));
    await setCheckins(f, { minutes: 60 }).expect(200);
    await job.run(NOON);
    expect((await mine(f))[0].title).toBe('Ali is away from your saved places');
  });

  it('sends once per interval, then again when the next one is due, and only inside the chosen hours', async () => {
    const f = await familyWithDevice(ctx);
    await sharing(f);
    await fixAt(f, 30.05, 31.24, new Date(NOON.getTime() - 60_000));
    await setCheckins(f, { minutes: 120, fromMinute: 600, toMinute: 1080 }).expect(200); // 10:00 to 18:00

    await job.run(new Date('2026-03-05T09:30:00Z'));
    expect(await mine(f)).toHaveLength(0); // before the window
    await job.run(NOON);
    expect(await mine(f)).toHaveLength(1);
    await job.run(new Date('2026-03-05T12:30:00Z'));
    await job.run(new Date('2026-03-05T13:10:00Z'));
    expect(await mine(f)).toHaveLength(1); // not before two hours have passed
    await job.run(new Date('2026-03-05T14:05:00Z'));
    expect(await mine(f)).toHaveLength(2);
    await job.run(new Date('2026-03-05T19:00:00Z'));
    expect(await mine(f)).toHaveLength(2); // after the window
  });

  it('sends nothing when the phone has never reported a location, and nothing after sharing is switched off', async () => {
    const f = await familyWithDevice(ctx);
    await sharing(f);
    await setCheckins(f, { minutes: 60 }).expect(200);
    await job.run(NOON);
    expect(await mine(f)).toHaveLength(0);

    await fixAt(f, 30.05, 31.24, new Date(NOON.getTime() - 60_000));
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: false }).expect(200);
    await job.run(NOON);
    expect(await mine(f)).toHaveLength(0);
  });

  it('says plainly when the last position is old', async () => {
    const f = await familyWithDevice(ctx);
    await sharing(f);
    await fixAt(f, 30.05, 31.24, new Date(NOON.getTime() - 6 * 3_600_000), 4);
    await setCheckins(f, { minutes: 60 }).expect(200);
    await job.run(NOON);
    const [n] = await mine(f);
    expect(n.title).toBe('Ali: no recent location');
    expect(n.body).toContain('6 h ago');
    expect(n.body).toContain('may be off or offline');
  });
});

describe('text and time helpers', () => {
  it('formats the text without coordinates', () => {
    expect(checkinText('Sam', 30_000, null, false, null, false)).toEqual({ title: 'Sam: location check-in', body: 'Updated just now. Open Location for the map.' });
    expect(checkinText('Sam', 20 * 60_000, 'Home', true, 50, false).title).toBe('Sam is at Home');
  });
  it('reads the family-local minute of the day', () => {
    expect(localMinuteOfDay('UTC', new Date('2026-03-05T07:30:00Z'))).toBe(450);
    expect(localMinuteOfDay('Africa/Cairo', new Date('2026-03-05T07:30:00Z'))).toBe(9 * 60 + 30); // UTC+2 in March
  });
});
