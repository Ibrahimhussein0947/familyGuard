import { auth, createCtx, Ctx, destroyCtx, PASSWORD, registerParent } from './helpers';

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

describe('paying by bank or Telebirr and sending the receipt', () => {
  let ctx: Ctx;
  const two = process.env.ADMIN_TWO_STEP;
  const run = Date.now().toString(36).toUpperCase();
  const code = `M${run}`.slice(0, 30);
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx(); });
  afterAll(async () => {
    await ctx.prisma.paymentClaim.deleteMany({ where: { planCode: code } });
    await ctx.prisma.payment.deleteMany({ where: { planCode: code } });
    await ctx.prisma.paymentMethod.deleteMany({ where: { name: run } });
    await ctx.prisma.subscription.deleteMany({ where: { plan: { code } } });
    await ctx.prisma.subscriptionPlan.deleteMany({ where: { code } });
    process.env.ADMIN_TWO_STEP = two;
    await destroyCtx(ctx);
  });

  it('turns the plan on only after staff approve, once for each transaction number', async () => {
    const boss = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: boss.email }, data: { role: 'ADMIN' } });
    const admin = auth((await ctx.http().post('/v1/admin/login').send({ email: boss.email, password: PASSWORD }).expect(200)).body.accessToken);
    const p = await registerParent(ctx);
    const parent = auth(p.token);
    await ctx.http().post('/v1/admin/plans').set(admin).send({ code, name: 'Manual test', price: 100, currency: 'ETB', maxChildren: 3, active: true, reason: 'test plan' }).expect(200);
    const method = { kind: 'CBE', name: run, accountName: 'Test Holder', accountNumber: '1000000000000', active: true };
    await ctx.http().post('/v1/admin/payment-methods').set(parent).send(method).expect((r) => expect([401, 403]).toContain(r.status));
    const methodId = (await ctx.http().post('/v1/admin/payment-methods').set(admin).send(method).expect(200)).body.id;

    const offer = (await ctx.http().get('/v1/billing/manual').set(parent).expect(200)).body;
    expect(offer.methods.map((m: { id: string }) => m.id)).toContain(methodId);

    const send = (transactionNo: string, file: Buffer) => ctx.http().post('/v1/billing/claims').set(parent)
      .field('planCode', code).field('months', '3').field('methodId', methodId).field('transactionNo', transactionNo).attach('receipt', file, 'r.png');
    await send(`ft ${run} 1`, Buffer.from('not a picture')).expect(400);
    const claim = (await send(`ft ${run} 1`, PNG).expect(201)).body;
    expect(claim).toMatchObject({ amountCents: 30000, status: 'PENDING', transactionNo: `FT${run}1` });
    await send(`FT-${run}-1`, PNG).expect(409);

    const plan = () => ctx.prisma.subscription.findFirst({ where: { plan: { code }, status: 'ACTIVE' } });
    expect(await plan()).toBeNull();
    const got = await ctx.http().get(`/v1/admin/payment-claims/${claim.id}/receipt`).set(admin).expect(200);
    expect(got.headers['content-type']).toContain('image/png');
    await ctx.http().post(`/v1/admin/payment-claims/${claim.id}/approve`).set(admin).expect(200);
    expect(await plan()).not.toBeNull();
    await ctx.http().post(`/v1/admin/payment-claims/${claim.id}/approve`).set(admin).expect(409);
    await send(`FT${run}1`, PNG).expect(409);

    const second = (await send(`ft ${run} 2`, PNG).expect(201)).body;
    await ctx.http().post(`/v1/admin/payment-claims/${second.id}/reject`).set(admin).send({ reason: 'Money not received' }).expect(200);
    await send(`ft ${run} 2`, PNG).expect(201);
  });

  it('records invite money as paid once, and drops unpaid money when the payment is cancelled', async () => {
    const boss = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: boss.email }, data: { role: 'ADMIN' } });
    const admin = auth((await ctx.http().post('/v1/admin/login').send({ email: boss.email, password: PASSWORD }).expect(200)).body.accessToken);
    const inviter = await registerParent(ctx);
    const invited = await registerParent(ctx);
    const reward = await ctx.prisma.inviteReward.create({ data: { familyId: inviter.familyId, invitedFamilyId: invited.familyId, amountCents: 2500 } });
    const pay = () => ctx.http().post(`/v1/admin/invite-rewards/${reward.id}/paid`).set(admin).send({ reference: 'TX12345' });
    await ctx.http().get('/v1/admin/invite-rewards').set(auth(inviter.token)).expect((r) => expect([401, 403]).toContain(r.status));
    await pay().expect(200);
    await pay().expect(404);
    const list = (await ctx.http().get('/v1/admin/invite-rewards').set(admin).expect(200)).body;
    expect(list.find((x: { id: string }) => x.id === reward.id).status).toBe('PAID');

    const other = await registerParent(ctx);
    await ctx.prisma.inviteReward.create({ data: { familyId: inviter.familyId, invitedFamilyId: other.familyId, amountCents: 2500 } });
    const payment = await ctx.prisma.payment.create({ data: { familyId: other.familyId, planCode: 'LEARN', amountCents: 10000, currency: 'ETB', months: 1, method: 'BANK', reference: `V${Date.now()}`, recordedBy: inviter.userId } });
    await ctx.http().post(`/v1/admin/payments/${payment.id}/void`).set(admin).send({ reason: 'entered twice' }).expect(200);
    expect(await ctx.prisma.inviteReward.count({ where: { invitedFamilyId: other.familyId } })).toBe(0);
  });
});
