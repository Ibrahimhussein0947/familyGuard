import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';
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

  it('lets a child only ask, and the family owner decides', async () => {
    await sell();
    const f = await family();
    const invite = () => ctx.http().post('/v1/device/learn/ask-invite').set(f.deviceAuth).expect(200);
    await invite();
    await invite();
    const { requests } = await state(f.parent.token);
    expect(requests).toHaveLength(1);
    expect(requests[0].kind).toBe('INVITE');
    const answer = (token: string) => ctx.http().post(`/v1/billing/learn/requests/${requests[0].id}`).set(auth(token)).send({ approve: true });
    await answer((await registerParent(ctx)).token).expect(404); // not another family's parent
    expect((await answer(f.parent.token).expect(200)).body.requests).toHaveLength(0);
    await answer(f.parent.token).expect(404);
  });

  it('owes the inviting parent money once', async () => {
    await sell();
    await ctx.prisma.subscriptionPlan.update({ where: { code: 'LEARN' }, data: { inviteRewardCents: 2500 } });
    const inviter = await registerParent(ctx);
    const invited = await registerParent(ctx);
    const { inviteCode } = await state(inviter.token);
    await ctx.http().post('/v1/billing/learn/invite').set(auth(invited.token)).send({ code: inviteCode }).expect(200);
    expect((await pay(invited.familyId)).rewardCents).toBe(2500);
    await pay(invited.familyId);
    const after = await state(inviter.token);
    expect([after.owedCents, after.paidCents, after.until]).toEqual([2500, 0, null]);
    const saved = await ctx.http().put('/v1/billing/learn/payout').set(auth(inviter.token)).send({ kind: 'TELEBIRR', name: 'Abebe', account: '0911000000' }).expect(200);
    expect(saved.body.payout.account).toBe('0911000000');
    await ctx.prisma.subscriptionPlan.update({ where: { code: 'LEARN' }, data: { inviteRewardCents: 0 } });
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

  it('shows the child the card, and an invitation only after a parent agrees', async () => {
    await sell();
    const f = await family();
    const card = async () => (await ctx.http().get('/v1/device/learn/membership').set(f.deviceAuth).expect(200)).body;
    await state(f.parent.token); // makes the family's invite code
    expect(await card()).toMatchObject({ offered: true, priceCents: 10000, until: null, invitation: null });
    await ctx.http().post('/v1/device/learn/ask-invite').set(f.deviceAuth).expect(200);
    expect(await card()).toMatchObject({ invite: 'PENDING', invitation: null });
    const { requests, inviteCode, inviteMessage } = await state(f.parent.token);
    expect(inviteMessage).toContain(inviteCode);
    await ctx.http().post(`/v1/billing/learn/requests/${requests[0].id}`).set(auth(f.parent.token)).send({ approve: true }).expect(200);
    const after = await card();
    expect(after.invitation).toContain(inviteCode);
    expect(after).not.toHaveProperty('payout');
  });

  it('tells staff who invited whom and what was earned, and nobody else', async () => {
    const two = process.env.ADMIN_TWO_STEP;
    process.env.ADMIN_TWO_STEP = 'off';
    try {
      await sell();
      await ctx.prisma.subscriptionPlan.update({ where: { code: 'LEARN' }, data: { inviteRewardCents: 2500 } });
      const boss = await registerParent(ctx);
      await ctx.prisma.user.update({ where: { email: boss.email }, data: { role: 'ADMIN' } });
      const token = (await ctx.http().post('/v1/admin/login').send({ email: boss.email, password: PASSWORD }).expect(200)).body.accessToken;
      const [inviter, invited] = [await registerParent(ctx), await registerParent(ctx)];
      const { inviteCode } = await state(inviter.token);
      await ctx.http().post('/v1/billing/learn/invite').set(auth(invited.token)).send({ code: inviteCode }).expect(200);
      await ctx.prisma.payment.create({ data: { familyId: invited.familyId, planCode: 'LEARN', amountCents: 10000, currency: 'ETB', months: 1, method: 'BANK', reference: `I${Date.now()}`, recordedBy: boss.userId } });
      await pay(invited.familyId);
      await ctx.http().get('/v1/admin/invites').set(auth(inviter.token)).expect((r) => expect([401, 403]).toContain(r.status));
      const report = (await ctx.http().get('/v1/admin/invites').set(auth(token)).expect(200)).body;
      const row = report.inviters.find((x: { email: string }) => x.email === inviter.email);
      expect(row).toMatchObject({ code: inviteCode, invited: 1, paying: 1, broughtCents: 10000, owedCents: 2500, paidOutCents: 0 });
      expect(row.families[0]).toMatchObject({ email: invited.email, paidCents: 10000, reward: { amountCents: 2500, status: 'OWED' } });
      await ctx.prisma.subscriptionPlan.update({ where: { code: 'LEARN' }, data: { inviteRewardCents: 0 } });
    } finally {
      process.env.ADMIN_TWO_STEP = two;
    }
  });
});
