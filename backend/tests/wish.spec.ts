import { fulfilment, parsePath, simplePath } from '../src/learn/wish';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

const topics = [{ subject: 'math', topic: 'Fractions' }, { subject: 'english', topic: 'Tenses' }];

describe('wish planning', () => {
  it('keeps only real topics from the AI and counts a step only when the topic is strong', () => {
    const path = parsePath('[{"subject":"math","topic":"Fractions","why":"Start here"},{"subject":"math","topic":"Invented"}]', topics)!;
    expect(path).toEqual([{ subject: 'math', topic: 'Fractions', why: 'Start here' }]);
    expect(parsePath('no idea', topics)).toBeNull();
    expect(simplePath('I want to be good at math', topics, []).map((s) => s.subject)).toEqual(['math']);
    const known = (level: string) => [{ subject: 'math', topic: 'Fractions', percent: 90, level, sets: 3 }];
    expect(fulfilment(path, [])).toMatchObject({ fulfilled: 0, percent: 0 });
    expect(fulfilment(path, known('IMPROVING'))).toMatchObject({ fulfilled: 0, next: { state: 'IN_PROGRESS' } });
    expect(fulfilment(path, known('STRONG'))).toMatchObject({ fulfilled: 1, percent: 100, next: null });
  });
});

describe('a child\'s wish', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('makes a path, shows it to the parent and does not count as a study day', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 6 } });
    expect((await ctx.http().get('/v1/device/learn/wish').set(f.deviceAuth).expect(200)).body.wish).toBeNull();
    await ctx.http().put('/v1/device/learn/wish').set(f.deviceAuth).send({ wish: 'x' }).expect(400);
    const made = (await ctx.http().put('/v1/device/learn/wish').set(f.deviceAuth).send({ wish: 'I want to be good at math' }).expect(200)).body.wish;
    expect(made.total).toBeGreaterThan(0);
    expect(made.fulfilled).toBe(0);
    const seen = (await ctx.http().get(`/v1/children/${f.child.id}/learn/dashboard`).set(auth(f.parent.token)).expect(200)).body.wish;
    expect(seen.wish).toBe('I want to be good at math');
    expect((await ctx.http().get('/v1/device/learn').set(f.deviceAuth).expect(200)).body.streak).toBe(0);
  });
});
