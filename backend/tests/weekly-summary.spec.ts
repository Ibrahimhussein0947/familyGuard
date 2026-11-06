import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { summaryText, WeeklySummaryService } from '../src/reports/weekly-summary.service';

let ctx: Ctx;
let job: WeeklySummaryService;
beforeAll(async () => { ctx = await createCtx(); job = ctx.app.get(WeeklySummaryService); });
afterAll(async () => { await destroyCtx(ctx); });
beforeEach(() => { ctx.push.notified.length = 0; });

const MIN = 60_000;
const TOKEN = (s: string) => `fcm-token-${s}-${'x'.repeat(40)}`;

async function familyWithWeek(opts: { usage?: boolean; tz?: string } = {}) {
  const f = await familyWithDevice(ctx);
  if (opts.tz) await ctx.prisma.user.update({ where: { id: f.parent.userId }, data: { timezone: opts.tz } });
  await ctx.http().put('/v1/notifications/push-token').set(auth(f.parent.token)).send({ token: TOKEN(f.child.id.slice(0, 8)) }).expect(200);
  if (opts.usage !== false) {
    await ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [{ packageName: 'com.roblox.client', label: 'Roblox', categoryKey: 'games' }] }).expect(200);
    await ctx.http().post('/v1/device/usage').set(f.deviceAuth).send({ entries: [
      { date: '2026-02-25', packageName: 'com.roblox.client', foregroundMs: 100 * MIN, launchCount: 2 }, // week before
      { date: '2026-03-03', packageName: 'com.roblox.client', foregroundMs: 150 * MIN, launchCount: 5 },
      { date: '2026-03-05', packageName: 'com.roblox.client', foregroundMs: 50 * MIN, launchCount: 2 },
    ] }).expect(200);
  }
  return f;
}

const mine = (f: Awaited<ReturnType<typeof familyWithWeek>>) =>
  ctx.prisma.notification.findMany({ where: { userId: f.parent.userId, type: 'REPORT_READY' } });

describe('weekly summary notification', () => {
  it('waits until Monday 08:00 family time, then sends last week once with a push', async () => {
    const f = await familyWithWeek();
    await job.run(new Date('2026-03-09T07:00:00Z')); // Monday 07:00 UTC
    expect(await mine(f)).toHaveLength(0);

    const r = await job.run(new Date('2026-03-09T08:30:00Z'));
    expect(r.sent).toBeGreaterThanOrEqual(1);
    const [n] = await mine(f);
    expect(n.title).toContain('week: 3 h 20 min'); // 150 + 50 minutes
    expect(n.body).toContain('+100% vs the week before');
    expect(n.body).toContain('most used: Roblox (3 h 20 min)');
    expect(n.data).toMatchObject({ kind: 'WEEKLY', childId: f.child.id, weekStart: '2026-03-02' });

    await new Promise((res) => setTimeout(res, 300)); // push fan-out is fire-and-forget
    const push = ctx.push.notified.find((p) => p.token === TOKEN(f.child.id.slice(0, 8)));
    expect(push?.data).toMatchObject({ type: 'REPORT_READY', kind: 'WEEKLY', childId: f.child.id, weekStart: '2026-03-02' });
  });

  it('never sends the same week twice, but catches up later in the week', async () => {
    const f = await familyWithWeek();
    await job.run(new Date('2026-03-11T12:00:00Z')); // backend was down on Monday: Wednesday run still sends
    expect(await mine(f)).toHaveLength(1);
    await job.run(new Date('2026-03-09T09:00:00Z'));
    await job.run(new Date('2026-03-11T13:00:00Z'));
    expect(await mine(f)).toHaveLength(1);
    // the next Monday it is a different week and (with no new usage) nothing to report
    await job.run(new Date('2026-03-16T09:00:00Z'));
    expect(await mine(f)).toHaveLength(1);
  });

  it('uses the owner timezone: Auckland is already on Monday morning while UTC is still Sunday', async () => {
    const nz = await familyWithWeek({ tz: 'Pacific/Auckland' });
    const utc = await familyWithWeek();
    await job.run(new Date('2026-03-08T19:30:00Z')); // Mon 08:30 in Auckland (UTC+13), Sun 19:30 in UTC
    expect((await mine(nz)).map((n) => (n.data as { weekStart: string }).weekStart)).toEqual(['2026-03-02']);
    // the UTC family is still inside the week of Mar 2, so it only gets the week before (Feb 23), never Mar 2 early
    expect((await mine(utc)).map((n) => (n.data as { weekStart: string }).weekStart)).toEqual(['2026-02-23']);
  });

  it('sends nothing for a week without measured usage', async () => {
    const f = await familyWithWeek({ usage: false });
    await job.run(new Date('2026-03-09T09:00:00Z'));
    expect(await mine(f)).toHaveLength(0);
  });

  it('every guardian of the family gets it', async () => {
    const f = await familyWithWeek();
    const second = await registerParent(ctx, 'Second');
    await ctx.prisma.familyMember.create({ data: { familyId: f.parent.familyId, userId: second.userId, role: 'GUARDIAN' } });
    await job.run(new Date('2026-03-09T09:00:00Z'));
    expect(await mine(f)).toHaveLength(1);
    expect(await ctx.prisma.notification.count({ where: { userId: second.userId, type: 'REPORT_READY' } })).toBe(1);
  });

  it('a guardian can opt out; the setting is on by default and validated', async () => {
    const f = await familyWithWeek();
    const me = () => ctx.http().get('/v1/me').set(auth(f.parent.token)).expect(200);
    expect((await me()).body.weeklySummary).toBe(true);
    await ctx.http().patch('/v1/me').set(auth(f.parent.token)).send({ weeklySummary: 'no' }).expect(400);
    const r = await ctx.http().patch('/v1/me').set(auth(f.parent.token)).send({ weeklySummary: false }).expect(200);
    expect(r.body.weeklySummary).toBe(false);
    expect((await me()).body.weeklySummary).toBe(false);
    await ctx.http().patch('/v1/me').set(auth(f.parent.token)).send({ timezone: 'UTC' }).expect(200); // other edits keep the choice
    expect((await me()).body.weeklySummary).toBe(false);

    await job.run(new Date('2026-03-09T09:00:00Z'));
    expect(await mine(f)).toHaveLength(0);
    await new Promise((res) => setTimeout(res, 300));
    expect(ctx.push.notified.find((p) => p.token === TOKEN(f.child.id.slice(0, 8)))).toBeUndefined();
  });

  it('opting out affects only that guardian, and opting back in delivers the week once', async () => {
    const f = await familyWithWeek();
    const other = await registerParent(ctx, 'Other');
    await ctx.prisma.familyMember.create({ data: { familyId: f.parent.familyId, userId: other.userId, role: 'GUARDIAN' } });
    await ctx.http().patch('/v1/me').set(auth(f.parent.token)).send({ weeklySummary: false }).expect(200);
    const count = (userId: string) => ctx.prisma.notification.count({ where: { userId, type: 'REPORT_READY' } });

    await job.run(new Date('2026-03-09T09:00:00Z'));
    expect(await count(f.parent.userId)).toBe(0);
    expect(await count(other.userId)).toBe(1);

    await ctx.http().patch('/v1/me').set(auth(f.parent.token)).send({ weeklySummary: true }).expect(200);
    await job.run(new Date('2026-03-10T09:00:00Z'));
    await job.run(new Date('2026-03-10T10:00:00Z'));
    expect(await count(f.parent.userId)).toBe(1); // caught up once
    expect(await count(other.userId)).toBe(1); // not sent twice to the one who already had it
  });

  it('text is short, factual and singular/plural correct', () => {
    const base = {
      kind: 'WEEKLY', childName: 'Ali', from: '2026-03-02', to: '2026-03-08', totalMs: 45 * MIN, dailyAverageMs: 6 * MIN, activeDays: 1, days: [], busiestDay: null,
      topApps: [], byCategory: [], previous: { from: '', to: '', totalMs: 0 }, changePct: null, deviceLimitDaysExceeded: 1,
    } as never;
    const t = summaryText(base);
    expect(t.title).toBe("Ali's week: 45 min");
    expect(t.body).toBe('1 day over the daily limit · 6 min a day on average.');
  });
});
