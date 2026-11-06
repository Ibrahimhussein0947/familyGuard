import { RetentionService } from '../src/retention/retention.service';
import { createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('data retention and account deletion', () => {
  it('purges raw usage older than 90 days but keeps recent rows', async () => {
    const f = await familyWithDevice(ctx);
    const d = (n: number) => new Date(Date.now() - n * 86_400_000);
    await ctx.prisma.applicationUsage.createMany({ data: [
      { deviceId: f.device.deviceId, usageDate: d(120), packageName: 'com.old.app', foregroundMs: 1n },
      { deviceId: f.device.deviceId, usageDate: d(5), packageName: 'com.new.app', foregroundMs: 1n },
    ] });
    await ctx.app.get(RetentionService).run();
    const left = await ctx.prisma.applicationUsage.findMany({ where: { deviceId: f.device.deviceId } });
    expect(left.map((r) => r.packageName)).toEqual(['com.new.app']);
  });

  it('deletes an account and all its data only after the grace period', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/me/delete').set({ Authorization: `Bearer ${f.parent.token}` }).send({ password: 'correct-horse-battery' }).expect(200);
    const svc = ctx.app.get(RetentionService);
    await svc.run(); // right now: still within grace
    expect(await ctx.prisma.user.count({ where: { id: f.parent.userId } })).toBe(1);

    await svc.run(new Date(Date.now() + 15 * 86_400_000)); // 15 days later
    expect(await ctx.prisma.user.count({ where: { id: f.parent.userId } })).toBe(0);
    expect(await ctx.prisma.childProfile.count({ where: { id: f.child.id } })).toBe(0);
    expect(await ctx.prisma.device.count({ where: { id: f.device.deviceId } })).toBe(0);
    expect(await ctx.prisma.consentRecord.count({ where: { childId: f.child.id } })).toBe(0);
  });

  it('cancelling deletion inside the grace period keeps everything', async () => {
    const p = await registerParent(ctx);
    const h = { Authorization: `Bearer ${p.token}` };
    await ctx.http().post('/v1/me/delete').set(h).send({ password: 'correct-horse-battery' }).expect(200);
    await ctx.http().post('/v1/me/cancel-deletion').set(h).expect(200);
    await ctx.app.get(RetentionService).run(new Date(Date.now() + 30 * 86_400_000));
    expect(await ctx.prisma.user.count({ where: { id: p.userId } })).toBe(1);
  });
});
