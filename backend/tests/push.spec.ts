import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent, waitFor } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });
beforeEach(() => { ctx.push.notified.length = 0; ctx.push.invalidTokens.clear(); });

const TOKEN = (s: string) => `fcm-token-${s}-${'x'.repeat(40)}`;
const put = (token: string, tok: string, extra: Record<string, unknown> = {}) =>
  ctx.http().put('/v1/notifications/push-token').set(auth(token)).send({ token: tok, ...extra });

describe('parent push token registration', () => {
  it('requires login and a plausible token', async () => {
    await ctx.http().put('/v1/notifications/push-token').send({ token: TOKEN('a') }).expect(401);
    const p = await registerParent(ctx);
    await put(p.token, 'short').expect(400);
    await put(p.token, TOKEN('a'), { platform: 'toaster' }).expect(400);
    await put(p.token, TOKEN('a')).expect(200);
  });

  it('is idempotent and a token belongs to exactly one user (it moves with the phone)', async () => {
    const a = await registerParent(ctx, 'A'); const b = await registerParent(ctx, 'B');
    const tok = TOKEN('shared');
    await put(a.token, tok).expect(200); await put(a.token, tok).expect(200);
    expect(await ctx.prisma.parentPushToken.count({ where: { token: tok } })).toBe(1);
    await put(b.token, tok).expect(200); // phone handed to another guardian
    const row = await ctx.prisma.parentPushToken.findUniqueOrThrow({ where: { token: tok } });
    expect(row.userId).toBe(b.userId);
  });

  it('logout removes only the caller\'s own token', async () => {
    const a = await registerParent(ctx, 'A'); const b = await registerParent(ctx, 'B');
    await put(a.token, TOKEN('mine')).expect(200);
    await put(b.token, TOKEN('theirs')).expect(200);
    const r = await ctx.http().delete('/v1/notifications/push-token').set(auth(a.token)).send({ token: TOKEN('theirs') }).expect(200);
    expect(r.body.removed).toBe(0); // cannot delete someone else's token
    const ok = await ctx.http().delete('/v1/notifications/push-token').set(auth(a.token)).send({ token: TOKEN('mine') }).expect(200);
    expect(ok.body.removed).toBe(1);
    expect(await ctx.prisma.parentPushToken.count({ where: { token: TOKEN('theirs') } })).toBe(1);
  });

  it('keeps only the 10 newest tokens per user', async () => {
    const p = await registerParent(ctx);
    for (let i = 0; i < 12; i++) { await put(p.token, TOKEN(`cap-${p.userId.slice(0, 4)}-${i}`)).expect(200); await new Promise((r) => setTimeout(r, 5)); }
    expect(await ctx.prisma.parentPushToken.count({ where: { userId: p.userId } })).toBe(10);
  });
});

describe('push alerts to guardians', () => {
  async function executedBlock(f: Awaited<ReturnType<typeof familyWithDevice>>) {
    const r = await ctx.http().post(`/v1/children/${f.child.id}/apps/block`).set(auth(f.parent.token)).send({ packageName: 'com.example.game' }).expect(200);
    const id = r.body.commands[0].id;
    await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200);
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'RECEIVED' }).expect(200);
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth)
      .send({ status: 'EXECUTED', result: { verified: true, tier: 'BASIC', code: 'OVERLAY_GUARD_ACTIVE' } }).expect(200);
    return id as string;
  }

  it('a confirmed restriction pushes a visible alert to every registered phone of that family\'s guardians', async () => {
    const f = await familyWithDevice(ctx);
    await put(f.parent.token, TOKEN('phone1')).expect(200);
    await put(f.parent.token, TOKEN('phone2')).expect(200);
    const id = await executedBlock(f);
    expect(await waitFor(() => ctx.push.notified.length >= 2)).toBe(true);
    const mine = ctx.push.notified.filter((n) => n.token.startsWith('fcm-token-phone'));
    expect(mine.map((n) => n.token).sort()).toEqual([TOKEN('phone1'), TOKEN('phone2')].sort());
    expect(mine[0]).toMatchObject({ title: 'Restriction applied', data: { type: 'RESTRICTION_APPLIED', commandId: id } });
  });

  it('does not alert guardians of other families', async () => {
    const f = await familyWithDevice(ctx);
    const stranger = await registerParent(ctx, 'Stranger');
    await put(stranger.token, TOKEN('stranger')).expect(200);
    await executedBlock(f);
    await new Promise((r) => setTimeout(r, 300));
    expect(ctx.push.notified.some((n) => n.token === TOKEN('stranger'))).toBe(false);
  });

  it('deletes a token the provider reports as unregistered, and keeps working tokens', async () => {
    const f = await familyWithDevice(ctx);
    await put(f.parent.token, TOKEN('dead')).expect(200);
    await put(f.parent.token, TOKEN('alive')).expect(200);
    ctx.push.invalidTokens.add(TOKEN('dead'));
    await executedBlock(f);
    expect(await waitFor(async () => (await ctx.prisma.parentPushToken.count({ where: { token: TOKEN('dead') } })) === 0)).toBe(true);
    expect(await ctx.prisma.parentPushToken.count({ where: { token: TOKEN('alive') } })).toBe(1);
  });

  it('a push failure never breaks the device acknowledgement', async () => {
    const f = await familyWithDevice(ctx);
    await put(f.parent.token, TOKEN('boom')).expect(200);
    const original = ctx.push.notify.bind(ctx.push);
    ctx.push.notify = async () => { throw new Error('provider down'); };
    try {
      const id = await executedBlock(f); // would throw inside executedBlock if the ack failed
      const done = await ctx.http().get(`/v1/commands/${id}`).set(auth(f.parent.token)).expect(200);
      expect(done.body.status).toBe('EXECUTED');
    } finally { ctx.push.notify = original; }
  });

  it('sends no push when nobody registered a phone, but still stores the notification', async () => {
    const f = await familyWithDevice(ctx);
    await executedBlock(f);
    await new Promise((r) => setTimeout(r, 200));
    expect(ctx.push.notified.length).toBe(0);
    const n = await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200);
    expect(n.body.some((x: { type: string }) => x.type === 'RESTRICTION_APPLIED')).toBe(true);
  });
});
