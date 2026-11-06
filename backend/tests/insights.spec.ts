import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { evaluate, InsightInput } from '../src/insights/rules';

const MIN = 60_000;
const dates = ['2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06', '2026-03-07', '2026-03-08']; // Mon..Sun

function input(minutesPerDay: number[], extra: Partial<InsightInput> = {}): InsightInput {
  return {
    childName: 'Ali', from: dates[0], to: dates[6],
    days: dates.map((date, i) => ({ date, totalMs: minutesPerDay[i] * MIN })),
    previousTotalMs: 0, categories: {}, previousCategories: {}, hasBedtimeSchedule: true, ...extra,
  };
}
const kinds = (i: InsightInput) => evaluate(i).map((x) => x.kind);

describe('insight rules (pure)', () => {
  it('says nothing without enough data', () => {
    expect(evaluate(input([400, 400, 0, 0, 0, 0, 0]))).toEqual([]); // 2 active days
  });

  it('excessive usage: notice at 3 h/day, warning at 4 h/day, nothing below', () => {
    expect(kinds(input([150, 150, 150, 150, 150, 150, 150]))).toEqual([]);
    const n = evaluate(input([190, 190, 190, 190, 190, 190, 190]));
    expect(n[0]).toMatchObject({ kind: 'EXCESSIVE_USAGE', severity: 'NOTICE' });
    const w = evaluate(input([250, 250, 250, 250, 250, 250, 250]));
    expect(w[0]).toMatchObject({ kind: 'EXCESSIVE_USAGE', severity: 'WARNING' });
    expect(w[0].evidence).toMatchObject({ from: dates[0], to: dates[6], averageMinutesPerDay: 250, totalMinutes: 1750 });
  });

  it('limit violations count days over the weekday/weekend limit and list them as evidence', () => {
    const limit = { weekdayMinutes: 90, weekendMinutes: 150 };
    // Mon 100 (over), Tue 80, Wed 95 (over), Thu 60, Fri 60, Sat 140 (under weekend limit), Sun 160 (over)
    const r = evaluate(input([100, 80, 95, 60, 60, 140, 160], { deviceLimit: limit })).find((x) => x.kind === 'LIMIT_VIOLATIONS')!;
    expect(r.severity).toBe('NOTICE');
    expect((r.evidence.daysOver as unknown[]).length).toBe(3);
    expect(r.evidence.daysOver).toEqual([{ date: '2026-03-02', minutes: 100 }, { date: '2026-03-04', minutes: 95 }, { date: '2026-03-08', minutes: 160 }]);
    const w = evaluate(input([100, 100, 100, 100, 60, 60, 60], { deviceLimit: limit })).find((x) => x.kind === 'LIMIT_VIOLATIONS')!;
    expect(w.severity).toBe('WARNING');
    expect(kinds(input([100, 60, 60, 60, 60, 60, 60], { deviceLimit: limit }))).not.toContain('LIMIT_VIOLATIONS'); // a single day is not a pattern
  });

  it('entertainment trend needs both a relative and an absolute rise', () => {
    const base = [60, 60, 60, 60, 60, 60, 60];
    const rose = evaluate(input(base, { categories: { games: 200 * MIN, video: 60 * MIN }, previousCategories: { games: 120 * MIN, video: 60 * MIN } })).find((x) => x.kind === 'ENTERTAINMENT_TREND')!;
    expect(rose.evidence).toMatchObject({ minutes: 260, previousMinutes: 180, changePct: 44 });
    expect(rose.message).toContain('rose 44%');
    // +50% but only 15 minutes more: not worth a notice
    expect(kinds(input(base, { categories: { games: 45 * MIN }, previousCategories: { games: 30 * MIN } }))).not.toContain('ENTERTAINMENT_TREND');
    // education time is not entertainment
    expect(kinds(input(base, { categories: { education: 500 * MIN }, previousCategories: { education: 100 * MIN } }))).not.toContain('ENTERTAINMENT_TREND');
  });

  it('habit change reports drops as well as rises, and ignores small changes', () => {
    const base = [60, 60, 60, 60, 60, 60, 60]; // 420 min
    const up = evaluate(input(base, { previousTotalMs: 200 * MIN })).find((x) => x.kind === 'HABIT_CHANGE')!;
    expect(up.message).toContain('rose 110%');
    const down = evaluate(input(base, { previousTotalMs: 900 * MIN })).find((x) => x.kind === 'HABIT_CHANGE')!;
    expect(down.message).toContain('fell 53%');
    expect(kinds(input(base, { previousTotalMs: 400 * MIN }))).not.toContain('HABIT_CHANGE'); // +5%
    expect(kinds(input(base, { previousTotalMs: 0 }))).not.toContain('HABIT_CHANGE'); // nothing to compare with
  });

  it('suggests a bedtime schedule only when none exists and use is not light', () => {
    expect(kinds(input([130, 130, 130, 130, 130, 130, 130], { hasBedtimeSchedule: false }))).toContain('SCHEDULE_SUGGESTION');
    expect(kinds(input([130, 130, 130, 130, 130, 130, 130], { hasBedtimeSchedule: true }))).not.toContain('SCHEDULE_SUGGESTION');
    expect(kinds(input([60, 60, 60, 60, 60, 60, 60], { hasBedtimeSchedule: false }))).not.toContain('SCHEDULE_SUGGESTION');
  });

  it('never produces a late-night insight (hourly data is not collected)', () => {
    const all = evaluate(input([300, 300, 300, 300, 300, 300, 300], { deviceLimit: { weekdayMinutes: 60, weekendMinutes: 60 }, previousTotalMs: 100 * MIN, hasBedtimeSchedule: false }));
    expect(all.map((x) => x.kind)).not.toContain('LATE_NIGHT_USAGE' as never);
  });
});

describe('insights API', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

  async function seed(prevMin: number, curMin: number) {
    const f = await familyWithDevice(ctx);
    await ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [{ packageName: 'com.roblox.client', label: 'Roblox', categoryKey: 'games' }] }).expect(200);
    const entries: unknown[] = [];
    for (let k = 1; k <= 7; k++) entries.push({ date: day(-k), packageName: 'com.roblox.client', foregroundMs: curMin * MIN, launchCount: 1 });
    for (let k = 8; k <= 14; k++) entries.push({ date: day(-k), packageName: 'com.roblox.client', foregroundMs: prevMin * MIN, launchCount: 1 });
    await ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries }).expect(200);
    return f;
  }

  it('computes insights from stored usage, with evidence, and does not repeat them on reload', async () => {
    const f = await seed(60, 200); // 200 min/day vs 60 min/day before, no bedtime schedule
    const get = () => ctx.http().get(`/v1/children/${f.child.id}/insights`).set(auth(f.parent.token)).expect(200);
    const r = (await get()).body;
    expect(r.enoughData).toBe(true);
    expect(r.window).toEqual({ from: day(-7), to: day(-1) });
    const byKind = Object.fromEntries(r.insights.map((i: { kind: string }) => [i.kind, i]));
    expect(Object.keys(byKind).sort()).toEqual(['ENTERTAINMENT_TREND', 'EXCESSIVE_USAGE', 'HABIT_CHANGE', 'SCHEDULE_SUGGESTION']);
    expect(byKind.EXCESSIVE_USAGE.evidence).toMatchObject({ averageMinutesPerDay: 200, totalMinutes: 1400, from: day(-7), to: day(-1) });
    expect(byKind.ENTERTAINMENT_TREND.evidence).toMatchObject({ minutes: 1400, previousMinutes: 420, changePct: 233 });
    expect(r.insights[0].severity).not.toBe('INFO'); // most important first
    await get();
    expect(await ctx.prisma.aiRecommendation.count({ where: { childId: f.child.id } })).toBe(4);
  });

  it('a dismissed insight stays dismissed for that window; other families cannot dismiss it', async () => {
    const f = await seed(60, 200);
    const list = (await ctx.http().get(`/v1/children/${f.child.id}/insights`).set(auth(f.parent.token)).expect(200)).body.insights;
    const id = list[0].id;
    const stranger = await registerParent(ctx, 'Stranger');
    await ctx.http().post(`/v1/insights/${id}/dismiss`).set(auth(stranger.token)).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/insights`).set(auth(stranger.token)).expect(404);
    await ctx.http().post(`/v1/insights/${id}/dismiss`).set(auth(f.parent.token)).expect(200);
    const after = (await ctx.http().get(`/v1/children/${f.child.id}/insights`).set(auth(f.parent.token)).expect(200)).body.insights;
    expect(after.map((i: { id: string }) => i.id)).not.toContain(id);
    expect(after).toHaveLength(list.length - 1);
    await ctx.http().get(`/v1/children/${f.child.id}/insights`).expect(401);
  });

  it('with no usage it reports that there is not enough data instead of inventing insights', async () => {
    const f = await familyWithDevice(ctx);
    const r = (await ctx.http().get(`/v1/children/${f.child.id}/insights`).set(auth(f.parent.token)).expect(200)).body;
    expect(r.enoughData).toBe(false);
    expect(r.insights).toEqual([]);
  });
});
