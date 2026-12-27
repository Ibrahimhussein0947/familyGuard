import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { extendLearn } from '../src/billing/learn-membership';

describe('Learn membership', () => {
  let ctx: Ctx;
  const DAY = 86_400_000;
  beforeAll(async () => { ctx = await createCtx(); });
  // the plan switches the lock on for every family, so it must not be left behind for other tests
  afterAll(async () => {
    await ctx.prisma.subscriptionPlan.deleteMany({ where: { code: 'LEARN' } });
    await destroyCtx(ctx);
  });

  const family = async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    return f;
  };
  const sell = () => ctx.prisma.subscriptionPlan.upsert({
    where: { code: 'LEARN' }, update: { active: true },
    create: { code: 'LEARN', name: 'Learn', priceCents: 10000, currency: 'ETB', maxChildren: 8, features: {} },
  });
  const pay = (familyId: string, months = 1) => ctx.prisma.$transaction((tx) => extendLearn(tx, familyId, months));
  const state = async (token: string) => (await ctx.http().get('/v1/billing/learn').set(auth(token)).expect(200)).body;

  it('stays open until a price is set, then locks Learn and tells the parent once when the child asks', async () => {
    const f = await family();
    const home = (code: number) => ctx.http().get('/v1/device/learn').set(f.deviceAuth).expect(code);
    await home(200);
    await sell();
    expect((await home(402)).body.code).toBe('LEARN_MEMBERSHIP');
    for (let i = 0; i < 2; i++) await ctx.http().post('/v1/device/learn/ask-parent').set(f.deviceAuth).expect(200);
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, title: 'Learn membership' } })).toBe(1);
    await pay(f.parent.familyId);
    await home(200);
    expect((await state(f.parent.token)).required).toBe(true);
  });

  it('is not offered as a family plan', async () => {
    await sell();
    const p = await registerParent(ctx);
    const offer = (await ctx.http().get('/v1/billing').set(auth(p.token)).expect(200)).body;
    expect(offer.plans.map((x: { code: string }) => x.code)).not.toContain('LEARN');
    expect((await ctx.http().get('/v1/plans').expect(200)).body.map((x: { code: string }) => x.code)).not.toContain('LEARN');
  });

  it('gives the inviting family free days once, on the first payment only', async () => {
    await sell();
    const inviter = await registerParent(ctx);
    const invited = await registerParent(ctx);
    const use = (token: string, code: string) => ctx.http().post('/v1/billing/learn/invite').set(auth(token)).send({ code });
    const { inviteCode } = await state(inviter.token);
    await use(inviter.token, inviteCode).expect(400); // not yourself
    await use(invited.token, 'NOSUCHCODE').expect(400);
    await use(invited.token, inviteCode.toLowerCase()).expect(200);
    await use(invited.token, inviteCode).expect(400); // only once
    await use(inviter.token, (await state(invited.token)).inviteCode).expect(400); // not each other

    expect((await state(inviter.token)).until).toBeNull();
    expect((await pay(invited.familyId)).rewardedOwnerId).toBe(inviter.userId);
    expect((await pay(invited.familyId)).rewardedOwnerId).toBeNull();
    const after = await state(inviter.token);
    expect(after.rewards).toBe(1);
    const days = (new Date(after.until).getTime() - Date.now()) / DAY;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
  });
});
