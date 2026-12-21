import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('uninstall guard', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('tells the parent about a blocked attempt and when the guard is switched off', async () => {
    const f = await familyWithDevice(ctx);
    const beat = (uninstallGuard: boolean) => ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({ uninstallGuard }).expect(200);
    const count = (title: string) => ctx.prisma.notification.count({ where: { userId: f.parent.userId, title } });

    await beat(true);
    await beat(true);
    expect((await ctx.http().get('/v1/families').set(auth(f.parent.token)).expect(200)).body[0].children[0].devices[0].uninstallGuard).toBe(true);
    expect(await count('Uninstall guard turned off')).toBe(0);
    await beat(false);
    await beat(false);
    expect(await count('Uninstall guard turned off')).toBe(1);

    await ctx.http().post('/v1/device/removal-attempts').set(auth(f.parent.token)).send({}).expect(401);
    await ctx.http().post('/v1/device/removal-attempts').set(f.deviceAuth).send({}).expect(200);
    expect(await count('Tried to remove FamilyGuard')).toBe(1);
    expect(await ctx.prisma.auditLog.count({ where: { familyId: f.parent.familyId, action: 'REMOVAL_ATTEMPT_BLOCKED' } })).toBe(1);
  });
});
