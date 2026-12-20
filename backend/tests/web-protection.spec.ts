import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

/** A stand-in for the AI: answers from a table and records every question, so tests can prove what was (not) sent. */
class FakeAi implements TextWriter {
  model = 'fake'; calls: string[] = [];
  table: Record<string, { category: string; confidence: number }> = {};
  async write(_system: string, user: string) {
    this.calls.push(user);
    const asked = user.split('\n').slice(1);
    return JSON.stringify({ results: asked.map((d) => ({ domain: d, ...(this.table[d] ?? { category: 'NONE', confidence: 90 }) })) });
  }
}

let ctx: Ctx; const ai = new FakeAi();
beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai)); });
afterAll(async () => {
  await ctx.prisma.webDomainCategory.deleteMany({ where: { source: 'AI' } });
  await destroyCtx(ctx);
});
beforeEach(() => { ai.calls = []; ai.table = {}; });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const put = (f: F, body: Record<string, boolean>) =>
  ctx.http().put(`/v1/children/${f.child.id}/web-protection`).set(auth(f.parent.token)).send({
    blockAdult: false, blockGambling: false, blockHarmful: false, blockDangerous: false, safeSearch: false, aiCheck: false, ...body,
  });
const policy = async (f: F) => (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;

describe('switches and policy', () => {
  it('everything is off until a parent switches it on, and the phone gets no lists', async () => {
    const f = await familyWithDevice(ctx);
    expect((await policy(f)).webProtection).toEqual({ adult: false, gambling: false, harmful: false, dangerous: false, safeSearch: false, aiCheck: false });
    const l = (await ctx.http().get('/v1/device/web-lists').set(f.deviceAuth).expect(200)).body;
    expect(l).toMatchObject({ version: 'off', categories: {} });
    const v = (await ctx.http().get(`/v1/children/${f.child.id}/web-protection`).set(auth(f.parent.token)).expect(200)).body;
    expect(v).toMatchObject({ adult: false, gambling: false, aiCheck: false, aiAvailable: true, blockedAlertsLast7Days: 0 });
  });

  it('a switch lands in the signed policy and goes to the phone as a command', async () => {
    const f = await familyWithDevice(ctx);
    const r = await put(f, { blockAdult: true, blockGambling: true, safeSearch: true }).expect(200);
    expect(r.body).toBeTruthy();
    const p = await policy(f);
    expect(p.webProtection).toEqual({ adult: true, gambling: true, harmful: false, dangerous: false, safeSearch: true, aiCheck: false });
    expect(p.signature).toBeTruthy();
    const cmds = await ctx.prisma.remoteCommand.findMany({ where: { deviceId: f.device.deviceId, type: 'UPDATE_WEBSITE_RULE' } });
    expect(cmds.length).toBeGreaterThan(0);
  });

  it('"allow despite protection" is a rule of its own: it reaches the policy and does not make the child "only these websites"', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/websites`).set(auth(f.parent.token)).send({ rules: [{ mode: 'UNBLOCK', domain: 'fine-site.com' }] }).expect(200);
    const rules = (await policy(f)).websiteRules;
    expect(rules).toEqual([{ mode: 'UNBLOCK', domain: 'fine-site.com' }]);
    expect(rules.some((r: { mode: string }) => r.mode === 'ALLOW')).toBe(false);
  });

  it("another family's parent cannot read or change it, and a bad body is refused", async () => {
    const f = await familyWithDevice(ctx);
    const other = await registerParent(ctx);
    const body = { blockAdult: true, blockGambling: false, blockHarmful: false, blockDangerous: false, safeSearch: false, aiCheck: false };
    const w = await ctx.http().put(`/v1/children/${f.child.id}/web-protection`).set(auth(other.token)).send(body);
    expect([403, 404]).toContain(w.status);
    const r = await ctx.http().get(`/v1/children/${f.child.id}/web-protection`).set(auth(other.token));
    expect([403, 404]).toContain(r.status);
    await ctx.http().put(`/v1/children/${f.child.id}/web-protection`).set(auth(f.parent.token)).send({ blockAdult: 'yes' }).expect(400);
    await ctx.http().put(`/v1/children/${f.child.id}/web-protection`).send(body).expect(401);
  });
});

describe('category lists', () => {
  it('only the switched-on categories are sent, and an unchanged version says so', async () => {
    const f = await familyWithDevice(ctx);
    await put(f, { blockAdult: true }).expect(200);
    const l = (await ctx.http().get('/v1/device/web-lists').set(f.deviceAuth).expect(200)).body;
    expect(l.changed).toBe(true);
    expect(Object.keys(l.categories)).toEqual(['ADULT']);
    expect(l.categories.ADULT).toContain('pornhub.com');
    expect(l.categories.ADULT).not.toContain('bet365.com');
    const same = (await ctx.http().get('/v1/device/web-lists').query({ version: l.version }).set(f.deviceAuth).expect(200)).body;
    expect(same).toEqual({ version: l.version, changed: false });
    await put(f, { blockAdult: true, blockGambling: true }).expect(200);
    const both = (await ctx.http().get('/v1/device/web-lists').query({ version: l.version }).set(f.deviceAuth).expect(200)).body;
    expect(both.changed).toBe(true);
    expect(both.categories.GAMBLING).toContain('bet365.com');
  });
  it('needs a device login', async () => { await ctx.http().get('/v1/device/web-lists').expect(401); });
});

describe('AI check of unknown domain names', () => {
  it('is refused unless the parent switched it on', async () => {
    const f = await familyWithDevice(ctx);
    const r = await ctx.http().post('/v1/device/web-classify').set(f.deviceAuth).send({ domains: ['new-site-1.com'] }).expect(403);
    expect(r.body.code ?? r.body.message?.code).toBe('AI_CHECK_OFF');
    expect(ai.calls).toHaveLength(0);
  });

  it('sends only bare domain names, caches the answer, and never asks twice', async () => {
    const f = await familyWithDevice(ctx);
    await put(f, { blockGambling: true, aiCheck: true }).expect(200);
    ai.table = { 'lucky-spins-test.com': { category: 'GAMBLING', confidence: 96 }, 'maybe-test.com': { category: 'ADULT', confidence: 50 } };
    const r = (await ctx.http().post('/v1/device/web-classify').set(f.deviceAuth).send({ domains: ['lucky-spins-test.com', 'maybe-test.com', 'boring-test.com', 'http://evil.com/path?x=1', '10.0.0.1'] }).expect(200)).body;
    expect(r.configured).toBe(true);
    expect(r.results).toEqual({ 'lucky-spins-test.com': 'GAMBLING', 'maybe-test.com': null, 'boring-test.com': null });
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0]).not.toMatch(/http|\/|\?|10\.0/); // no URL, path, query or IP ever reaches the AI
    const again = (await ctx.http().post('/v1/device/web-classify').set(f.deviceAuth).send({ domains: ['lucky-spins-test.com', 'boring-test.com'] }).expect(200)).body;
    expect(again.results).toEqual({ 'lucky-spins-test.com': 'GAMBLING', 'boring-test.com': null });
    expect(ai.calls).toHaveLength(1); // served from the cache
    // a confident AI verdict then shows up in the list for the next phone
    const l = (await ctx.http().get('/v1/device/web-lists').set(f.deviceAuth).expect(200)).body;
    expect(l.categories.GAMBLING).toContain('lucky-spins-test.com');
  });

  it('never overwrites an imported list entry, and known list domains are not sent to the AI', async () => {
    const f = await familyWithDevice(ctx);
    await put(f, { blockAdult: true, aiCheck: true }).expect(200);
    ai.table = { 'pornhub.com': { category: 'NONE', confidence: 99 } };
    const r = (await ctx.http().post('/v1/device/web-classify').set(f.deviceAuth).send({ domains: ['pornhub.com'] }).expect(200)).body;
    expect(r.results['pornhub.com']).toBe('ADULT');
    expect(ai.calls).toHaveLength(0);
  });

  it('rejects an empty or oversized batch', async () => {
    const f = await familyWithDevice(ctx);
    await put(f, { aiCheck: true }).expect(200);
    await ctx.http().post('/v1/device/web-classify').set(f.deviceAuth).send({ domains: [] }).expect(400);
    await ctx.http().post('/v1/device/web-classify').set(f.deviceAuth).send({ domains: Array.from({ length: 21 }, (_, i) => `a${i}.com`) }).expect(400);
  });
});

describe('block reports', () => {
  const report = (f: F, entries: unknown[]) => ctx.http().post('/v1/device/web-blocked').set(f.deviceAuth).send({ entries });
  const alerts = async (f: F) => (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId, type: 'SAFETY_ALERT' } })).filter((n) => (n.data as { kind?: string } | null)?.kind === 'WEB_BLOCKED');

  it('makes one stored alert per category per day, naming the domains, however many attempts', async () => {
    const f = await familyWithDevice(ctx);
    const a = (await report(f, [{ domain: 'bet365.com', category: 'GAMBLING', count: 3 }, { domain: 'stake.com', category: 'GAMBLING', count: 1 }]).expect(200)).body;
    expect(a.alerts).toBe(1);
    const again = (await report(f, [{ domain: 'bet365.com', category: 'GAMBLING', count: 9 }]).expect(200)).body;
    expect(again.alerts).toBe(0);
    const other = (await report(f, [{ domain: 'pornhub.com', category: 'ADULT', count: 1 }]).expect(200)).body;
    expect(other.alerts).toBe(1);
    expect(await alerts(f)).toHaveLength(2);
    const sig = (await ctx.http().get(`/v1/children/${f.child.id}/safety-signals`).set(auth(f.parent.token)).expect(200)).body;
    const g = sig.find((s: { title: string }) => /gambling/.test(s.title));
    expect(g.kind).toBe('WEB_BLOCKED');
    expect(g.detail).toMatch(/4 attempts/);
    expect(g.detail).toMatch(/bet365\.com/);
    expect(g.detail).toMatch(/allow it under Internet protection/);
  });

  it('ignores junk domains, refuses unknown categories and needs a device login', async () => {
    const f = await familyWithDevice(ctx);
    expect((await report(f, [{ domain: '1.2.3.4', category: 'ADULT', count: 1 }]).expect(200)).body.alerts).toBe(0);
    await report(f, [{ domain: 'x.com', category: 'NOPE', count: 1 }]).expect(400);
    await report(f, []).expect(400);
    await ctx.http().post('/v1/device/web-blocked').send({ entries: [{ domain: 'x.com', category: 'ADULT', count: 1 }] }).expect(401);
  });

  it("a block report from one family's phone cannot alert another family", async () => {
    const a = await familyWithDevice(ctx); const b = await familyWithDevice(ctx);
    await report(a, [{ domain: 'bet365.com', category: 'GAMBLING', count: 1 }]).expect(200);
    expect(await alerts(b)).toHaveLength(0);
    expect(await alerts(a)).toHaveLength(1);
  });
});
