import { secondsPerQuestion } from '../src/learn/academic.service';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('learning report and rewards', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  const set = (seconds: number) => ({ kind: 'PRACTICE', correct: 4, createdAt: new Date(0), usedAt: new Date(seconds * 1000) });

  it('takes the middle time per question and ignores sets left open', () => {
    expect(secondsPerQuestion([])).toBeNull();
    expect(secondsPerQuestion([set(50), set(100), set(200)])).toBe(20);
    expect(secondsPerQuestion([set(50), set(100), set(7200)])).toBe(15);
  });

  it('lets a parent reward a child with minutes and words, which the phone receives', async () => {
    const f = await familyWithDevice(ctx);
    const url = `/v1/children/${f.child.id}/learn`;
    const send = (body: object) => ctx.http().post(`${url}/rewards`).set(auth(f.parent.token)).send(body);
    await send({ minutes: 0, note: '   ' }).expect(400);
    await send({ minutes: 500 }).expect(400);
    await send({ minutes: 15, note: 'Well done in maths' }).expect(201);
    const d = (await ctx.http().get(`${url}/dashboard?period=week`).set(auth(f.parent.token)).expect(200)).body;
    expect(d.rewards).toEqual([expect.objectContaining({ minutes: 15, note: 'Well done in maths' })]);
    expect(d.cheer).toBe('A reward from your parent! 15 extra minutes today. Well done in maths');
    expect(d.activity.days).toHaveLength(7);
    const grant = await ctx.prisma.timeGrant.aggregate({ where: { childId: f.child.id }, _sum: { minutes: true } });
    expect(grant._sum.minutes).toBe(15);
    // another family cannot reward this child
    const other = await familyWithDevice(ctx);
    await ctx.http().post(`${url}/rewards`).set(auth(other.parent.token)).send({ minutes: 10 }).expect(404);
  });
});
