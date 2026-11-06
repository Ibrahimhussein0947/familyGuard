import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

const fix = (lat: number, lng: number, capturedAt: string, accuracyM?: number) => ({ latitude: lat, longitude: lng, capturedAt, ...(accuracyM !== undefined ? { accuracyM } : {}) });

describe('location sharing: off by default, a guardian must turn it on', () => {
  it('policy says sharing is off until a guardian enables it, and the device cannot post fixes meanwhile', async () => {
    const f = await familyWithDevice(ctx);
    const pol = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(pol.locationSharingEnabled).toBe(false);

    const r = await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [fix(30.06, 31.25, new Date().toISOString())] }).expect(403);
    expect(r.body.message).toMatch(/turned off/i);
  });

  it('a guardian turns it on: the policy flag flips, a signed command is sent, and fixes are then accepted', async () => {
    const f = await familyWithDevice(ctx);
    const r = await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    expect(r.body.commands).toHaveLength(1);
    expect(r.body.commands[0].type).toBe('UPDATE_LOCATION_SHARING');

    const pol = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(pol.locationSharingEnabled).toBe(true);
    expect(pol.signature).toBeTruthy();

    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [fix(30.06, 31.25, new Date().toISOString(), 12)] }).expect(200);
    const latest = (await ctx.http().get(`/v1/children/${f.child.id}/location/latest`).set(auth(f.parent.token)).expect(200)).body;
    expect(latest.sharingEnabled).toBe(true);
    expect(latest.devices).toHaveLength(1);
    expect(latest.devices[0]).toMatchObject({ deviceId: f.device.deviceId, latitude: 30.06, longitude: 31.25, accuracyM: 12 });
  });

  it('turning it back off stops new fixes from being accepted, but does not delete the ones already stored', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [fix(1, 1, new Date().toISOString())] }).expect(200);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: false }).expect(200);

    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [fix(2, 2, new Date().toISOString())] }).expect(403);
    const latest = (await ctx.http().get(`/v1/children/${f.child.id}/location/latest`).set(auth(f.parent.token)).expect(200)).body;
    expect(latest.sharingEnabled).toBe(false);
    expect(latest.devices[0]).toMatchObject({ latitude: 1, longitude: 1 }); // the old fix is still there; only the future stopped
  });
});

describe('the child\'s permission grant is visible to the parent, separately from sharing being on', () => {
  it('reported on heartbeat, and shown per device even before any fix arrives', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    let latest = (await ctx.http().get(`/v1/children/${f.child.id}/location/latest`).set(auth(f.parent.token)).expect(200)).body;
    expect(latest.devices).toHaveLength(1);
    expect(latest.devices[0]).toMatchObject({ deviceId: f.device.deviceId, locationPermission: false, latitude: null });

    await ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({ locationPermission: true }).expect(200);
    latest = (await ctx.http().get(`/v1/children/${f.child.id}/location/latest`).set(auth(f.parent.token)).expect(200)).body;
    expect(latest.devices[0].locationPermission).toBe(true);
    expect(latest.devices[0].latitude).toBeNull(); // the permission alone does not invent a fix
  });
});

describe('ingest validation', () => {
  it('rejects bad coordinates, a batch that is too large, and a fix far in the future, but accepts the rest of a mixed batch', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [fix(200, 31, new Date().toISOString())] }).expect(400); // latitude out of range
    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [] }).expect(400); // empty batch
    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: Array.from({ length: 51 }, () => fix(1, 1, new Date().toISOString())) }).expect(400);

    const future = fix(5, 5, new Date(Date.now() + 3600_000).toISOString());
    const now = fix(6, 6, new Date().toISOString());
    const r = await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [future, now] }).expect(200);
    expect(r.body.accepted).toBe(1); // the far-future one is silently dropped, not stored as if it were real
    const latest = (await ctx.http().get(`/v1/children/${f.child.id}/location/latest`).set(auth(f.parent.token)).expect(200)).body;
    expect(latest.devices[0]).toMatchObject({ latitude: 6, longitude: 6 });
  });

  it('only a device token can post fixes', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/location').send({ fixes: [fix(1, 1, new Date().toISOString())] }).expect(401);
    await ctx.http().post('/v1/device/location').set(auth(f.parent.token)).send({ fixes: [fix(1, 1, new Date().toISOString())] }).expect(401);
  });
});

describe('history', () => {
  it('returns fixes in range, oldest first, scoped to one device when asked', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    const t0 = Date.now() - 3600_000;
    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({
      fixes: [fix(1, 1, new Date(t0).toISOString()), fix(2, 2, new Date(t0 + 1800_000).toISOString()), fix(3, 3, new Date().toISOString())],
    }).expect(200);

    const h = (await ctx.http().get(`/v1/children/${f.child.id}/location/history`).query({ from: new Date(t0 - 60_000).toISOString(), to: new Date().toISOString() }).set(auth(f.parent.token)).expect(200)).body;
    expect(h.map((x: { latitude: number }) => x.latitude)).toEqual([1, 2, 3]);
    expect(h[0].deviceId).toBe(f.device.deviceId);

    const narrow = (await ctx.http().get(`/v1/children/${f.child.id}/location/history`).query({ from: new Date(t0 + 60_000).toISOString(), to: new Date().toISOString() }).set(auth(f.parent.token)).expect(200)).body;
    expect(narrow).toHaveLength(2);
  });

  it('rejects a range over 7 days, a reversed range, and an unknown device for this child', async () => {
    const f = await familyWithDevice(ctx);
    const get = (q: Record<string, string>) => ctx.http().get(`/v1/children/${f.child.id}/location/history`).query(q).set(auth(f.parent.token));
    await get({ from: '2026-01-01T00:00:00Z', to: '2026-01-10T00:00:00Z' }).expect(400);
    await get({ from: '2026-01-05T00:00:00Z', to: '2026-01-01T00:00:00Z' }).expect(400);
    await get({ from: 'nope', to: new Date().toISOString() }).expect(400);
    await get({ from: new Date(Date.now() - 3600_000).toISOString(), to: new Date().toISOString(), deviceId: '11111111-1111-1111-1111-111111111111' }).expect(400);
  });

  it('is isolated per family: a stranger gets 404 on latest, history and the toggle', async () => {
    const f = await familyWithDevice(ctx);
    const stranger = await registerParent(ctx, 'Stranger');
    await ctx.http().get(`/v1/children/${f.child.id}/location/latest`).set(auth(stranger.token)).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/location/history`).query({ from: new Date(Date.now() - 3600_000).toISOString(), to: new Date().toISOString() }).set(auth(stranger.token)).expect(404);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(stranger.token)).send({ enabled: true }).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/location/latest`).expect(401);
  });
});

describe('retention', () => {
  it('location fixes older than the short retention window are purged, unlike fresher ones', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/location-sharing`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    const old = new Date(Date.now() - 20 * 24 * 3600_000);
    await ctx.prisma.deviceLocation.create({ data: { deviceId: f.device.deviceId, childId: f.child.id, latitude: 9, longitude: 9, capturedAt: old } });
    await ctx.http().post('/v1/device/location').set(f.deviceAuth).send({ fixes: [fix(8, 8, new Date().toISOString())] }).expect(200);

    const { RetentionService } = await import('../src/retention/retention.service');
    const retention = ctx.app.get(RetentionService);
    const out = await retention.run();
    expect(out.locations).toBeGreaterThanOrEqual(1);

    const left = await ctx.prisma.deviceLocation.findMany({ where: { deviceId: f.device.deviceId } });
    expect(left).toHaveLength(1);
    expect(left[0].latitude).toBe(8);
  });
});
