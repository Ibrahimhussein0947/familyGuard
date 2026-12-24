import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

describe('a child asks to add a number', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('the parent approves or declines, and only an approved number reaches the phone', async () => {
    const f = await familyWithDevice(ctx);
    const ask = (phone: string, name = 'Aunt') => ctx.http().post('/v1/device/contact-requests').set(f.deviceAuth).send({ name, phone });
    await ask('+251911000001').expect(409); // trusted contacts is off

    await ctx.http().put(`/v1/children/${f.child.id}/trusted-contacts`).set(auth(f.parent.token))
      .send({ enabled: true, contacts: [{ name: 'Mum', phone: '+251911999999' }] }).expect(200);
    await ask('0911000001').expect(400); // not the full number
    await ask('+251911999999').expect(409); // already allowed
    const a = (await ask('+251911000001').expect(201)).body;
    await ask('+251911000001').expect(409); // asked already
    const b = (await ask('+251911000002', 'Friend').expect(201)).body;

    const url = `/v1/children/${f.child.id}/contact-requests`;
    expect((await ctx.http().get(url).set(auth(f.parent.token)).expect(200)).body).toHaveLength(2);
    const stranger = await registerParent(ctx);
    await ctx.http().get(url).set(auth(stranger.token)).expect(404);
    const decide = (id: string, approve: boolean, token = f.parent.token) =>
      ctx.http().post(`/v1/contact-requests/${id}/decision`).set(auth(token)).send({ approve });
    await decide(a.id, true, stranger.token).expect(404);
    await decide(a.id, true).expect(200);
    await decide(a.id, true).expect(409);
    await decide(b.id, false).expect(200);

    const policy = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(policy.trustedContacts.map((c: { phone: string }) => c.phone).sort()).toEqual(['+251911000001', '+251911999999']);
    expect((await ctx.http().get(url).set(auth(f.parent.token)).expect(200)).body).toEqual([]);
  });
});
