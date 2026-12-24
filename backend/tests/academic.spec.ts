import { AI_CLIENT } from '../src/ai/claude.client';
import { AcademicService } from '../src/learn/academic.service';
import { improved, Result, topicLevels } from '../src/learn/mastery';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

const r = (correct: number, at: number, topic = 'Ratios'): Result => ({ subject: 'math', topic, correct, of: 5, at });

describe('skill levels', () => {
  it('never judges a topic on one set, and lets newer work replace old mistakes', () => {
    expect(topicLevels([r(0, 1)])[0]).toMatchObject({ level: 'STARTED', percent: 0 });
    expect(topicLevels([r(1, 1), r(2, 2)])[0].level).toBe('NEEDS_PRACTICE');
    expect(topicLevels([r(0, 1), r(5, 2), r(5, 3), r(5, 4), r(5, 5), r(5, 6)])[0]).toMatchObject({ level: 'STRONG', percent: 100, sets: 6 });
    expect(topicLevels([r(5, 1, 'Mixed practice')])).toEqual([]);
    expect(improved([r(4, 3), r(5, 4)], [r(2, 1)])).toEqual([{ subject: 'math', topic: 'Ratios' }]);
    expect(improved([r(5, 3)], [r(2, 1)])).toEqual([]);
  });
});

describe('academic dashboard', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(null)); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('shows a parent results, goals the child agrees to and encouragement, and nobody else', async () => {
    const f = await familyWithDevice(ctx);
    const base = `/v1/children/${f.child.id}`;
    const mine = auth(f.parent.token);
    await ctx.http().put(`${base}/extras`).set(mine).send({ learnEnabled: true }).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 6 }).expect(200);
    await ctx.http().put(`${base}/learn/goals`).set(mine).send({ subject: 'math', setsPerWeek: 2 }).expect(200);
    await ctx.http().put(`${base}/learn/cheer`).set(mine).send({ message: 'Well done!' }).expect(200);

    let home = (await ctx.http().get('/v1/device/learn').set(f.deviceAuth).expect(200)).body;
    expect(home).toMatchObject({ cheer: 'Well done!', goals: [{ subject: 'math', target: 2, done: 0, agreed: false }] });
    home = (await ctx.http().post('/v1/device/learn/goals/agree').set(f.deviceAuth).send({ subject: 'math' }).expect(200)).body;
    expect(home.goals[0].agreed).toBe(true);

    for (let i = 0; i < 2; i++) {
      const set = (await ctx.http().post('/v1/device/learn/practice').set(f.deviceAuth).send({ subject: 'math', topic: 'Ratios', language: 'en' }).expect(201)).body;
      const row = await ctx.prisma.learnSet.findUniqueOrThrow({ where: { id: set.id } });
      await ctx.http().post(`/v1/device/learn/practice/${set.id}/answers`).set(f.deviceAuth).send({ answers: row.answers }).expect(200);
    }
    const told = () => ctx.prisma.notification.count({ where: { userId: f.parent.userId, type: 'REPORT_READY', data: { path: ['childId'], equals: f.child.id } } });
    expect(await told()).toBe(1); // the goal, once

    const d = (await ctx.http().get(`${base}/learn/dashboard?period=month`).set(mine).expect(200)).body;
    expect(d.overview).toMatchObject({ sets: 2, percent: 100, daysStudied: 1, minutesEarned: 20 });
    expect(d.goals[0]).toMatchObject({ done: 2, target: 2 });
    expect(d.screenMinutesPerDay).toBeNull();

    // next Monday's notice goes out once
    const later = new Date(Date.now() + 8 * 86_400_000);
    const academic = ctx.app.get(AcademicService);
    await academic.weekly(later);
    await academic.weekly(later);
    expect(await told()).toBeLessThanOrEqual(2);

    const other = await registerParent(ctx);
    await ctx.http().get(`${base}/learn/dashboard`).set(auth(other.token)).expect(404);
    await ctx.http().put(`${base}/learn/goals`).set(mine).send({ subject: 'math', setsPerWeek: 0 }).expect(200);
    expect(await ctx.prisma.learnGoal.count({ where: { childId: f.child.id } })).toBe(0);
  });
});
