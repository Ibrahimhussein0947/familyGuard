import { constants, generateKeyPairSync, randomUUID, verify } from 'node:crypto';
import { canonical } from '../src/billing/telebirr.client';
import { auth, createCtx, Ctx, destroyCtx, registerParent } from './helpers';

// A stand-in for Telebirr: these tests prove our side of the exchange, not that Telebirr accepts it.
describe('Telebirr checkout', () => {
  let ctx: Ctx;
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const code = `T${randomUUID().slice(0, 8).toUpperCase()}`;
  let answer = { trade_status: 'WAIT_BUYER_PAY', total_amount: '0' };
  let signed = true;

  beforeAll(async () => {
    ctx = await createCtx();
    await ctx.prisma.subscriptionPlan.create({ data: { code, name: 'Birr plan', priceCents: 10000, currency: 'ETB', maxChildren: 3, features: {} } });
    for (const [k, v] of Object.entries({
      BASE_URL: 'https://telebirr.test', WEB_URL: 'https://telebirr.test/pay?', FABRIC_APP_ID: 'fabric', APP_SECRET: 'secret',
      MERCHANT_APP_ID: 'app', MERCHANT_CODE: '1000', NOTIFY_URL: 'https://api.test/notify',
      PRIVATE_KEY: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    })) process.env[`TELEBIRR_${k}`] = v;
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      const path = String(url);
      const body = JSON.parse(String(init!.body));
      if (body.sign) {
        signed &&= verify('sha256', Buffer.from(canonical(body)), { key: keys.publicKey, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, Buffer.from(body.sign, 'base64'));
      }
      const reply = path.endsWith('/token') ? { token: 'Bearer t' }
        : path.endsWith('/preOrder') ? { biz_content: { prepay_id: 'PRE1' } }
        : { biz_content: { ...answer, payment_order_id: `TB-${body.biz_content.merch_order_id}` } };
      return new Response(JSON.stringify(reply));
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    for (const k of Object.keys(process.env)) if (k.startsWith('TELEBIRR_')) delete process.env[k];
    await ctx.prisma.payment.deleteMany({ where: { planCode: code } });
    await ctx.prisma.subscription.deleteMany({ where: { plan: { code } } });
    await ctx.prisma.subscriptionPlan.delete({ where: { code } });
    await destroyCtx(ctx);
  });

  it('turns the plan on only when Telebirr itself says the right amount was paid, and only once', async () => {
    const p = await registerParent(ctx);
    const offer = (await ctx.http().get('/v1/billing').set(auth(p.token)).expect(200)).body;
    expect(offer.available).toBe(true);
    const order = (await ctx.http().post('/v1/billing/orders').set(auth(p.token)).send({ planCode: code, months: 2 }).expect(201)).body;
    expect(order.url).toContain('prepay_id=PRE1');
    expect(signed).toBe(true);
    const { merchOrderId } = await ctx.prisma.paymentOrder.findUniqueOrThrow({ where: { id: order.orderId } });

    const notify = () => ctx.http().post('/v1/billing/telebirr/notify').send({ merch_order_id: merchOrderId, trade_status: 'Completed' }).expect(200);
    const check = async () => (await ctx.http().post(`/v1/billing/orders/${order.orderId}/check`).set(auth(p.token)).expect(200)).body.paid;
    const payments = () => ctx.prisma.payment.count({ where: { familyId: p.familyId } });

    await notify(); // a callback that claims success is not believed
    expect(await check()).toBe(false);
    answer = { trade_status: 'PAY_SUCCESS', total_amount: '1.00' };
    expect(await check()).toBe(false);
    expect(await payments()).toBe(0);

    answer = { trade_status: 'PAY_SUCCESS', total_amount: '200.00' };
    expect(await check()).toBe(true);
    await notify();
    expect(await payments()).toBe(1);
    expect((await ctx.http().get('/v1/billing').set(auth(p.token)).expect(200)).body.current.name).toBe('Birr plan');

    const other = await registerParent(ctx);
    await ctx.http().post(`/v1/billing/orders/${order.orderId}/check`).set(auth(other.token)).expect(404);
  });
});
