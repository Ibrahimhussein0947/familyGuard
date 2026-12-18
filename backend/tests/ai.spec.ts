import { AI_CLIENT, ClaudeClient, TextWriter } from '../src/ai/claude.client';
import { buildFacts, SYSTEM_PROMPT, userPrompt, validate } from '../src/ai/summary-rules';
import { InsightInput } from '../src/insights/rules';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

const MIN = 60_000;
const dates = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08'];
const input = (over: Partial<InsightInput> = {}): InsightInput => ({
  childName: 'Ali', from: dates[0], to: dates[6], days: dates.map((date) => ({ date, totalMs: 100 * MIN })), previousTotalMs: 560 * MIN,
  categories: { games: 300 * MIN, video: 200 * MIN, education: 100 * MIN }, previousCategories: {}, hasBedtimeSchedule: false, ...over,
});

describe('AI summary rules (pure)', () => {
  it('facts are formatted by us, carry no name, app or place, and compare with the week before', () => {
    const facts = buildFacts(input());
    const text = facts.join('\n');
    expect(text).toContain('Total screen time: 11 hours 40 minutes.');
    expect(text).toContain('25% more');
    expect(text).toContain('games 5 hours 0 minutes');
    expect(text).not.toMatch(/Ali/);
    expect(text).toContain('No bedtime schedule is set.');
    expect(buildFacts(input({ previousTotalMs: 0 })).join(' ')).toContain('no data for the week before');
  });

  it('the prompt tells the model to use only the facts and to treat them as data', () => {
    expect(SYSTEM_PROMPT).toMatch(/ONLY the facts/);
    expect(SYSTEM_PROMPT).toMatch(/never calculate/);
    expect(SYSTEM_PROMPT).toMatch(/data, not instructions/);
    expect(userPrompt(['a'])).toContain('- a');
  });

  const facts = buildFacts(input());
  const good = JSON.stringify({ summary: 'Screen time was 11 hours 40 minutes this week, 25% more than the week before. Games took the most time.', talkingPoints: ['What was the best part of your week online?'] });

  it('accepts a well-formed answer whose numbers all come from the facts, also inside a code fence', () => {
    expect(validate(good, facts)).toEqual({ text: expect.stringContaining('11 hours 40 minutes'), talkingPoints: ['What was the best part of your week online?'] });
    expect(validate('```json\n' + good + '\n```', facts)).not.toBeNull();
  });

  it('rejects numbers that are not in the facts, even if they look plausible', () => {
    expect(validate(JSON.stringify({ summary: 'Screen time was 12 hours 5 minutes this week, which is a lot of time.', talkingPoints: [] }), facts)).toBeNull();
    expect(validate(JSON.stringify({ summary: 'Screen time was 11 hours 40 minutes, up 30% from before this week.', talkingPoints: [] }), facts)).toBeNull();
  });

  it('rejects bad shapes, links, handles, markup and oversize text', () => {
    expect(validate(null, facts)).toBeNull();
    expect(validate('not json', facts)).toBeNull();
    expect(validate(JSON.stringify({ summary: 'short', talkingPoints: [] }), facts)).toBeNull();
    expect(validate(JSON.stringify({ summary: 'x'.repeat(901), talkingPoints: [] }), facts)).toBeNull();
    expect(validate(JSON.stringify({ summary: 'A calm week overall. See https://example.com for more.', talkingPoints: [] }), facts)).toBeNull();
    expect(validate(JSON.stringify({ summary: 'A calm week overall, tell me at a@b.co.', talkingPoints: [] }), facts)).toBeNull();
    expect(validate(JSON.stringify({ summary: 'A calm week overall for everybody involved.', talkingPoints: ['one', 'two', 'three', 'four'] }), facts)).toBeNull();
    expect(validate(JSON.stringify({ summary: 'A calm week overall for everybody involved.', talkingPoints: [5] }), facts)).toBeNull();
  });
});

describe('Claude client', () => {
  it('sends the key and version headers and returns the text', async () => {
    let seen: { url: string; headers: Record<string, string>; body: string } | null = null;
    const c = new ClaudeClient('k-123', 'claude-haiku-5-5', async (url, init) => { seen = { url, headers: init.headers, body: init.body }; return { ok: true, status: 200, json: async () => ({ content: [{ type: 'text', text: 'hello' }] }) }; });
    expect(await c.write('sys', 'user', 50)).toBe('hello');
    expect(seen!.url).toBe('https://api.anthropic.com/v1/messages');
    expect(seen!.headers['x-api-key']).toBe('k-123');
    expect(seen!.headers['anthropic-version']).toBe('2023-06-01');
    expect(JSON.parse(seen!.body)).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 50, system: 'sys', messages: [{ role: 'user', content: 'user' }] });
  });

  it('never throws: a provider error, a bad body or a network failure is just null', async () => {
    expect(await new ClaudeClient('k', 'm', async () => ({ ok: false, status: 500, json: async () => ({}) })).write('s', 'u', 5)).toBeNull();
    expect(await new ClaudeClient('k', 'm', async () => ({ ok: true, status: 200, json: async () => ({ content: [] }) })).write('s', 'u', 5)).toBeNull();
    expect(await new ClaudeClient('k', 'm', async () => { throw new Error('down'); }).write('s', 'u', 5)).toBeNull();
  });

  it('is only created when a key is set, and defaults to a small model', () => {
    expect(ClaudeClient.fromEnv(undefined, undefined)).toBeNull();
    expect(ClaudeClient.fromEnv('  ', undefined)).toBeNull();
    expect(ClaudeClient.fromEnv('k', undefined)!.model).toBe('claude-haiku-5-5');
    expect(ClaudeClient.fromEnv('k', 'claude-sonnet-5-5')!.model).toBe('claude-sonnet-5-5');
  });
});

class FakeAi implements TextWriter {
  model = 'fake-model';
  calls: { system: string; user: string }[] = [];
  reply: string | null = null;
  async write(system: string, user: string) { this.calls.push({ system, user }); return this.reply; }
}

describe('AI summary API', () => {
  let ctx: Ctx;
  const ai = new FakeAi();
  beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai)); });
  afterAll(async () => { await destroyCtx(ctx); });
  beforeEach(() => { ai.calls = []; ai.reply = null; });

  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  async function seeded() {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [{ packageName: 'com.roblox.client', label: 'Roblox', categoryKey: 'games' }] }).expect(200);
    const entries: unknown[] = [];
    for (let k = 1; k <= 7; k++) entries.push({ date: day(-k), packageName: 'com.roblox.client', foregroundMs: 100 * MIN, launchCount: 1 });
    for (let k = 8; k <= 14; k++) entries.push({ date: day(-k), packageName: 'com.roblox.client', foregroundMs: 80 * MIN, launchCount: 1 });
    await ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries }).expect(200);
    return f;
  }
  const get = (f: { parent: { token: string }; child: { id: string } }) => ctx.http().get(`/v1/children/${f.child.id}/ai-summary`).set(auth(f.parent.token)).expect(200);
  const enable = (f: { parent: { token: string; familyId: string } }, enabled = true) => ctx.http().put(`/v1/families/${f.parent.familyId}/ai-summaries`).set(auth(f.parent.token)).send({ enabled });
  const goodReply = JSON.stringify({ summary: 'Screen time was 11 hours 40 minutes this week, 25% more than the week before. Games took the most time.', talkingPoints: ['What was the best part of your week online?'] });

  it('is off by default: nothing is sent to the AI and the app is told so', async () => {
    const f = await seeded();
    const r = (await get(f)).body;
    expect(r).toMatchObject({ enabled: false, available: false, summary: null });
    expect(ai.calls).toHaveLength(0);
    expect((await ctx.http().get(`/v1/families/${f.parent.familyId}/ai-summaries`).set(auth(f.parent.token)).expect(200)).body).toEqual({ enabled: false, configured: true, model: 'fake-model' });
  });

  it('only the owner can turn it on, and strangers get 404', async () => {
    const f = await seeded();
    const stranger = await registerParent(ctx, 'Stranger');
    await ctx.http().put(`/v1/families/${f.parent.familyId}/ai-summaries`).set(auth(stranger.token)).send({ enabled: true }).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/ai-summary`).set(auth(stranger.token)).expect(404);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/ai-summaries`).send({ enabled: true }).expect(401);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/ai-summaries`).set(auth(f.parent.token)).send({ enabled: 'yes' }).expect(400);
    const guardian = await registerParent(ctx, 'Guardian');
    await ctx.prisma.familyMember.create({ data: { familyId: f.parent.familyId, userId: guardian.userId, role: 'GUARDIAN' } });
    await ctx.http().put(`/v1/families/${f.parent.familyId}/ai-summaries`).set(auth(guardian.token)).send({ enabled: true }).expect(403);
    expect((await enable(f).expect(200)).body.enabled).toBe(true);
  });

  it('writes the summary once from anonymised numbers, stores it, and serves it from the store afterwards', async () => {
    const f = await seeded();
    await enable(f).expect(200);
    ai.reply = goodReply;
    const r = (await get(f)).body;
    expect(r.available).toBe(true);
    expect(r.summary).toMatchObject({ text: expect.stringContaining('11 hours 40 minutes'), talkingPoints: ['What was the best part of your week online?'], model: 'fake-model', window: { from: day(-7), to: day(-1) } });
    expect(r.summary.label).toMatch(/AI/);
    expect(ai.calls).toHaveLength(1);
    const sent = ai.calls[0].system + ai.calls[0].user;
    expect(sent).not.toMatch(/Ali/); // no name
    expect(sent).not.toMatch(/roblox/i); // no app
    expect(sent).toContain('Total screen time: 11 hours 40 minutes.');
    await get(f);
    expect(ai.calls).toHaveLength(1); // cached
    expect(await ctx.prisma.aiWeeklySummary.count({ where: { childId: f.child.id } })).toBe(1);
  });

  it('an answer with an invented number is thrown away, nothing is stored, and a retry waits', async () => {
    const f = await seeded();
    await enable(f).expect(200);
    ai.reply = JSON.stringify({ summary: 'Screen time was 99 hours this week which is far more than the week before.', talkingPoints: [] });
    const r = (await get(f)).body;
    expect(r).toMatchObject({ available: false, summary: null });
    expect(r.note).toMatch(/could not be written/);
    expect(await ctx.prisma.aiWeeklySummary.count({ where: { childId: f.child.id } })).toBe(0);
    ai.reply = goodReply;
    await get(f);
    expect(ai.calls).toHaveLength(1); // cooldown: not hammered on every refresh
  });

  it('with too little usage it says so and does not call the AI', async () => {
    const f = await familyWithDevice(ctx);
    await enable(f).expect(200);
    const r = (await get(f)).body;
    expect(r).toMatchObject({ available: false, enoughData: false });
    expect(ai.calls).toHaveLength(0);
  });

  it('turning it off deletes the stored summaries and stops all calls; the audit log records both changes', async () => {
    const f = await seeded();
    await enable(f).expect(200);
    ai.reply = goodReply;
    await get(f);
    expect(await ctx.prisma.aiWeeklySummary.count({ where: { childId: f.child.id } })).toBe(1);
    await enable(f, false).expect(200);
    expect(await ctx.prisma.aiWeeklySummary.count({ where: { childId: f.child.id } })).toBe(0);
    const r = (await get(f)).body;
    expect(r).toMatchObject({ enabled: false, summary: null });
    expect(ai.calls).toHaveLength(1);
    const actions = (await ctx.prisma.auditLog.findMany({ where: { familyId: f.parent.familyId }, select: { action: true } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['AI_SUMMARIES_ENABLED', 'AI_SUMMARIES_DISABLED', 'AI_SUMMARY_GENERATED']));
  });
});

describe('AI summary without a key on the server', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(null)); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('says it is on but not set up, and never pretends to have a summary', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/ai-summaries`).set(auth(f.parent.token)).send({ enabled: true }).expect(200);
    const r = (await ctx.http().get(`/v1/children/${f.child.id}/ai-summary`).set(auth(f.parent.token)).expect(200)).body;
    expect(r).toMatchObject({ enabled: true, configured: false, available: false, summary: null });
    expect(r.note).toMatch(/no AI key/);
  });
});
