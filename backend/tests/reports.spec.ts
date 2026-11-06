import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { ReportsService } from '../src/reports/reports.service';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

const MIN = 60_000;

/** Two weeks of known usage: week of 2026-03-02 (Mon) and the week after. */
async function seed() {
  const f = await familyWithDevice(ctx);
  await ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [
    { packageName: 'com.roblox.client', label: 'Roblox', categoryKey: 'games' },
    { packageName: 'com.google.android.youtube', label: 'YouTube', categoryKey: 'video' },
  ] }).expect(200);
  await ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries: [
    { date: '2026-02-25', packageName: 'com.roblox.client', foregroundMs: 30 * MIN, launchCount: 1 }, // previous week
    { date: '2026-03-02', packageName: 'com.roblox.client', foregroundMs: 40 * MIN, launchCount: 4 },
    { date: '2026-03-02', packageName: 'com.google.android.youtube', foregroundMs: 20 * MIN, launchCount: 2 },
    { date: '2026-03-04', packageName: 'com.roblox.client', foregroundMs: 100 * MIN, launchCount: 6 },
    { date: '2026-03-08', packageName: 'com.google.android.youtube', foregroundMs: 10 * MIN, launchCount: 1 }, // Sunday: last day of the week
    { date: '2026-03-09', packageName: 'com.roblox.client', foregroundMs: 55 * MIN, launchCount: 3 },        // next week, must not leak in
  ] }).expect(200);
  return f;
}

describe('weekly and monthly reports', () => {
  it('weekly report reconciles with the raw usage rows', async () => {
    const f = await seed();
    await ctx.http().put(`/v1/children/${f.child.id}/limits`).set(auth(f.parent.token)).send({ limits: [{ scope: 'DEVICE', weekdayMinutes: 90, weekendMinutes: 90 }] }).expect(200);
    // any day inside the week gives the same Monday-to-Sunday report
    const r = (await ctx.http().get(`/v1/children/${f.child.id}/reports/weekly?date=2026-03-05`).set(auth(f.parent.token)).expect(200)).body;
    expect(r.from).toBe('2026-03-02');
    expect(r.to).toBe('2026-03-08');
    expect(r.totalMs).toBe((40 + 20 + 100 + 10) * MIN);
    expect(r.days).toHaveLength(7);
    expect(r.days.map((d: { totalMs: number }) => d.totalMs / MIN)).toEqual([60, 0, 100, 0, 0, 0, 10]);
    expect(r.days.reduce((s: number, d: { totalMs: number }) => s + d.totalMs, 0)).toBe(r.totalMs);
    expect(r.activeDays).toBe(3);
    expect(r.busiestDay).toEqual({ date: '2026-03-04', totalMs: 100 * MIN });
    expect(r.topApps[0]).toMatchObject({ label: 'Roblox', category: 'games', ms: 140 * MIN, launches: 10 });
    expect(r.byCategory).toEqual([{ category: 'games', ms: 140 * MIN }, { category: 'video', ms: 30 * MIN }]);
    expect(r.previous.totalMs).toBe(30 * MIN);
    expect(r.changePct).toBe(466.7); // (170 - 30) / 30
    expect(r.deviceLimitDaysExceeded).toBe(1); // only the 100-minute day is over 90

    const stored = await ctx.prisma.weeklyReport.findMany({ where: { childId: f.child.id } });
    expect(stored).toHaveLength(1);
    expect(Number(stored[0].totalMs)).toBe(r.totalMs);
    // asking again updates the same row instead of adding one
    await ctx.http().get(`/v1/children/${f.child.id}/reports/weekly?date=2026-03-02`).set(auth(f.parent.token)).expect(200);
    expect(await ctx.prisma.weeklyReport.count({ where: { childId: f.child.id } })).toBe(1);
  });

  it('monthly report covers the whole month and compares with the previous one', async () => {
    const f = await seed();
    const m = (await ctx.http().get(`/v1/children/${f.child.id}/reports/monthly?month=2026-03`).set(auth(f.parent.token)).expect(200)).body;
    expect(m.from).toBe('2026-03-01');
    expect(m.to).toBe('2026-03-31');
    expect(m.days).toHaveLength(31);
    expect(m.totalMs).toBe((40 + 20 + 100 + 10 + 55) * MIN);
    expect(m.previous).toEqual({ from: '2026-02-01', to: '2026-02-28', totalMs: 30 * MIN });
    const feb = (await ctx.http().get(`/v1/children/${f.child.id}/reports/monthly?month=2026-02`).set(auth(f.parent.token)).expect(200)).body;
    expect(feb.days).toHaveLength(28);
    expect(feb.totalMs).toBe(30 * MIN);
    expect(feb.changePct).toBeNull(); // January has no data
  });

  it('an empty period is a valid report', async () => {
    const f = await familyWithDevice(ctx);
    const r = (await ctx.http().get(`/v1/children/${f.child.id}/reports/weekly?date=2026-03-02`).set(auth(f.parent.token)).expect(200)).body;
    expect(r.totalMs).toBe(0);
    expect(r.busiestDay).toBeNull();
    expect(r.topApps).toEqual([]);
    expect(r.changePct).toBeNull();
  });

  it('rejects bad dates and months', async () => {
    const f = await familyWithDevice(ctx);
    const get = (q: string) => ctx.http().get(`/v1/children/${f.child.id}/reports/${q}`).set(auth(f.parent.token));
    await get('weekly?date=nope').expect(400);
    await get('weekly').expect(400);
    await get('monthly?month=2026-13').expect(400);
    await get('monthly?month=2026-3').expect(400);
  });

  it('week boundaries: Sunday belongs to the week that started on the previous Monday', () => {
    expect(ReportsService.weekStart('2026-03-08').toISOString().slice(0, 10)).toBe('2026-03-02');
    expect(ReportsService.weekStart('2026-03-02').toISOString().slice(0, 10)).toBe('2026-03-02');
    expect(ReportsService.monthRange('2024-02').to.toISOString().slice(0, 10)).toBe('2024-02-29'); // leap year
  });

  it('exports PDFs, and only for guardians of that child', async () => {
    const f = await seed();
    const res = await ctx.http().get(`/v1/children/${f.child.id}/reports/weekly.pdf?date=2026-03-02`).set(auth(f.parent.token)).buffer(true)
      .parse((r, cb) => { const c: Buffer[] = []; r.on('data', (d: Buffer) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toContain('familyguard-weekly-2026-03-02.pdf');
    expect((res.body as Buffer).subarray(0, 5).toString()).toBe('%PDF-');
    expect((res.body as Buffer).length).toBeGreaterThan(1000);
    await ctx.http().get(`/v1/children/${f.child.id}/reports/monthly.pdf?month=2026-03`).set(auth(f.parent.token)).expect(200);

    const stranger = await registerParent(ctx, 'Stranger');
    await ctx.http().get(`/v1/children/${f.child.id}/reports/weekly?date=2026-03-02`).set(auth(stranger.token)).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/reports/monthly.pdf?month=2026-03`).set(auth(stranger.token)).expect(404);
    await ctx.http().get(`/v1/children/${f.child.id}/reports/weekly?date=2026-03-02`).expect(401);
  });
});
