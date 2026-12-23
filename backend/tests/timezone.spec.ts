import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('correcting the timezone', () => {
  it('moves rules saved on the old timezone and leaves others alone', async () => {
    const f = await familyWithDevice(ctx);
    const bed = { type: 'BEDTIME', daysMask: 127, startMinute: 1290, endMinute: 360 };
    await ctx.http().put(`/v1/children/${f.child.id}/schedules`).set(auth(f.parent.token))
      .send({ schedules: [{ ...bed, timezone: 'UTC' }, { ...bed, type: 'STUDY', timezone: 'Europe/London' }] }).expect(200);

    await ctx.http().patch('/v1/me').set(auth(f.parent.token)).send({ timezone: 'Africa/Addis_Ababa' }).expect(200);

    const rows = await ctx.prisma.schedule.findMany({ where: { childId: f.child.id }, orderBy: { type: 'asc' } });
    expect(Object.fromEntries(rows.map((r) => [r.type, r.timezone]))).toEqual({ BEDTIME: 'Africa/Addis_Ababa', STUDY: 'Europe/London' });
  });
});
