import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { PeriodSummaryService } from '../src/reports/period-summary.service';

let ctx: Ctx;
let job: PeriodSummaryService;
beforeAll(async () => { ctx = await createCtx(); job = ctx.app.get(PeriodSummaryService); });
afterAll(async () => { await destroyCtx(ctx); });

const MIN = 60_000;

async function family(entries: { date: string; minutes: number }[]) {
  const f = await familyWithDevice(ctx);
  await ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [{ packageName: 'com.roblox.client', label: 'Roblox', categoryKey: 'games' }] }).expect(200);
  if (entries.length) {
    await ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({
      entries: entries.map((e) => ({ date: e.date, packageName: 'com.roblox.client', foregroundMs: e.minutes * MIN, launchCount: 1 })),
    }).expect(200);
  }
  return f;
}
const mine = (f: Awaited<ReturnType<typeof family>>, kind: string) =>
  ctx.prisma.notification.findMany({ where: { userId: f.parent.userId, type: 'REPORT_READY' } }).then((l) => l.filter((n) => (n.data as { kind?: string } | null)?.kind === kind));

describe('profile settings', () => {
  it('daily summary is off and monthly is on until the guardian changes them', async () => {
    const p = await registerParent(ctx);
    const me = await ctx.http().get('/v1/me').set(auth(p.token)).expect(200);
    expect(me.body.dailySummary).toBe(false);
    expect(me.body.monthlySummary).toBe(true);
    const r = await ctx.http().patch('/v1/me').set(auth(p.token)).send({ dailySummary: true, monthlySummary: false }).expect(200);
    expect(r.body.dailySummary).toBe(true);
    expect(r.body.monthlySummary).toBe(false);
  });
});

describe('daily summary notification', () => {
  it('sends nothing while it is off, which is the default', async () => {
    const f = await family([{ date: '2026-03-05', minutes: 50 }]);
    await job.run(new Date('2026-03-05T21:00:00Z'));
    expect(await mine(f, 'DAILY')).toHaveLength(0);
  });

  it('waits until 20:00 family time, then sends today once, compared with yesterday', async () => {
    const f = await family([{ date: '2026-03-04', minutes: 100 }, { date: '2026-03-05', minutes: 50 }]);
    await ctx.http().patch('/v1/me').set(auth(f.parent.token)).send({ dailySummary: true }).expect(200);
    await job.run(new Date('2026-03-05T19:30:00Z'));
    expect(await mine(f, 'DAILY')).toHaveLength(0);

    await job.run(new Date('2026-03-05T20:30:00Z'));
    const [n] = await mine(f, 'DAILY');
    expect(n.title).toBe("Ali's today: 50 min");
    expect(n.body).toContain('-50% vs the day before');
    expect(n.body).toContain('most used: Roblox (50 min)');
    expect(n.body).not.toContain('a day on average');
    expect(n.data).toMatchObject({ kind: 'DAILY', childId: f.child.id, date: '2026-03-05' });

    await job.run(new Date('2026-03-05T22:00:00Z'));
    expect(await mine(f, 'DAILY')).toHaveLength(1); // never twice for the same day
    await job.run(new Date('2026-03-06T20:30:00Z'));
    expect(await mine(f, 'DAILY')).toHaveLength(1); // nothing measured the next day, so nothing is sent
  });
});

describe('monthly summary notification', () => {
  it('waits until 08:00 on the 1st, then sends last month once, compared with the month before', async () => {
    const f = await family([{ date: '2026-01-20', minutes: 40 }, { date: '2026-02-10', minutes: 60 }]);
    await job.run(new Date('2026-03-01T07:00:00Z'));
    expect(await mine(f, 'MONTHLY')).toHaveLength(0);

    await job.run(new Date('2026-03-01T09:00:00Z'));
    const [n] = await mine(f, 'MONTHLY');
    expect(n.title).toContain('month: 1 h 00 min');
    expect(n.body).toContain('+50% vs the month before');
    expect(n.data).toMatchObject({ kind: 'MONTHLY', childId: f.child.id, month: '2026-02' });

    await job.run(new Date('2026-03-01T12:00:00Z'));
    await job.run(new Date('2026-03-05T12:00:00Z'));
    expect(await mine(f, 'MONTHLY')).toHaveLength(1);
  });

  it('catches up later in the month and respects the opt-out', async () => {
    const f = await family([{ date: '2026-02-10', minutes: 60 }]);
    await job.run(new Date('2026-03-12T12:00:00Z')); // backend was down on the 1st
    expect(await mine(f, 'MONTHLY')).toHaveLength(1);

    const off = await family([{ date: '2026-02-10', minutes: 60 }]);
    await ctx.http().patch('/v1/me').set(auth(off.parent.token)).send({ monthlySummary: false }).expect(200);
    await job.run(new Date('2026-03-12T12:00:00Z'));
    expect(await mine(off, 'MONTHLY')).toHaveLength(0);
  });
});

describe('daily report and PDF', () => {
  it('returns one day compared with the day before, and a PDF for it', async () => {
    const f = await family([{ date: '2026-03-04', minutes: 100 }, { date: '2026-03-05', minutes: 50 }]);
    const r = await ctx.http().get(`/v1/children/${f.child.id}/reports/day`).query({ date: '2026-03-05' }).set(auth(f.parent.token)).expect(200);
    expect(r.body).toMatchObject({ kind: 'DAILY', from: '2026-03-05', to: '2026-03-05', totalMs: 50 * MIN, changePct: -50 });
    expect(r.body.days).toHaveLength(1);

    const pdf = await ctx.http().get(`/v1/children/${f.child.id}/reports/day.pdf`).query({ date: '2026-03-05' }).set(auth(f.parent.token)).buffer(true)
      .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (d: Buffer) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); }).expect(200);
    expect(pdf.headers['content-type']).toContain('application/pdf');
    expect(pdf.headers['content-disposition']).toContain('familyguard-daily-2026-03-05.pdf');
    expect((pdf.body as Buffer).subarray(0, 4).toString()).toBe('%PDF');
  });

  it('rejects a bad date and hides the child from a stranger', async () => {
    const f = await family([]);
    await ctx.http().get(`/v1/children/${f.child.id}/reports/day`).query({ date: 'yesterday' }).set(auth(f.parent.token)).expect(400);
    const stranger = await registerParent(ctx);
    await ctx.http().get(`/v1/children/${f.child.id}/reports/day`).query({ date: '2026-03-05' }).set(auth(stranger.token)).expect(404);
  });
});
