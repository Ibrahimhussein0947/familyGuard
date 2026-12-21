import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('the child allows the controls', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('a parent can look first, but nothing is enforced until the child taps Allow', async () => {
    const f = await familyWithDevice(ctx, { allow: false });
    const p = auth(f.parent.token);
    // the parent has set rules already: they are saved, but the phone is given nothing to enforce
    await ctx.http().put(`/v1/children/${f.child.id}/limits`).set(p).send({ limits: [{ scope: 'DEVICE', weekdayMinutes: 60, weekendMinutes: 90 }] }).expect(200);
    const before = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(before).toMatchObject({ controlsAllowed: false, limits: [], blockedApps: [], locationSharingEnabled: false });
    const saved = (await ctx.http().get(`/v1/children/${f.child.id}/policy`).set(p).expect(200)).body;
    expect(saved.limits).toHaveLength(1);

    // seeing is allowed (a usage sync), controlling is not
    await ctx.http().post(`/v1/devices/${f.device.deviceId}/sync`).set(p).send({}).catch(() => undefined);
    const block = await ctx.http().post(`/v1/children/${f.child.id}/apps/block`).set(p).send({ packageName: 'com.example.game' });
    expect([200, 409]).toContain(block.status);
    const find = await ctx.http().post(`/v1/devices/${f.device.deviceId}/find/ring`).set(p).send({});
    expect(find.status).toBe(409);
    expect(find.body.message).toMatch(/allow controls/);

    const families = (await ctx.http().get('/v1/families').set(p).expect(200)).body;
    expect(families[0].children[0].devices[0].controlsAllowedAt).toBeNull();

    // only the child's own phone can allow
    await ctx.http().post('/v1/device/controls/allow').set(p).expect(401);
    await ctx.http().post('/v1/device/controls/allow').set(f.deviceAuth).expect(200);
    await ctx.http().post('/v1/device/controls/allow').set(f.deviceAuth).expect(200); // asking twice changes nothing

    const after = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(after.controlsAllowed).toBe(true);
    expect(after.limits).toHaveLength(1);
    await ctx.http().post(`/v1/devices/${f.device.deviceId}/find/ring`).set(p).send({}).expect(200);
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, title: 'Controls allowed' } })).toBe(1);
    expect(await ctx.prisma.auditLog.count({ where: { familyId: f.parent.familyId, action: 'CONTROLS_ALLOWED' } })).toBe(1);
  });
});
