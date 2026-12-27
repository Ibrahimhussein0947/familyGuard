import { roadmap, teachingOrder } from '../src/learn/target';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

const at = (d: string) => Date.parse(`${d}T00:00:00Z`);

describe('the road to a dated goal', () => {
  it('learns what a skill needs before it', () => {
    const skills = [{ id: 'add', position: 0, needs: ['same'] }, { id: 'same', position: 1, needs: [] }, { id: 'mix', position: 2, needs: ['add'] }];
    expect(teachingOrder(skills).map((s) => s.id)).toEqual(['same', 'add', 'mix']);
  });

  it('shares what is left over the weeks left, and redraws it as time passes', () => {
    const items = ['a', 'b', 'c'].map((name) => ({ name, done: false }));
    const plan = roadmap(items, at('2027-01-01'), at('2027-01-28'), at('2027-01-01'));
    expect(plan.weeks.map((w) => w.learn)).toEqual([['a'], ['b'], ['c'], []]);
    expect(plan.weeks[3]).toMatchObject({ from: '2027-01-22', to: '2027-01-28' });
    expect(plan.tight).toBe(false);

    const later = roadmap([{ name: 'a', done: true }, ...items.slice(1)], at('2027-01-01'), at('2027-01-28'), at('2027-01-24'));
    expect(later).toMatchObject({ state: 'GOING', done: 1, total: 3 });
    expect(later.weeks).toEqual([{ from: '2027-01-22', to: '2027-01-28', learn: ['b', 'c'] }]);

    expect(roadmap(items, at('2027-01-01'), at('2027-01-08'), at('2027-01-08')).weeks[0].learn).toEqual(['a', 'b', 'c']);
    expect(roadmap(items, at('2027-01-01'), at('2027-01-08'), at('2027-01-09'))).toMatchObject({ state: 'PASSED', weeks: [] });
    expect(roadmap([{ name: 'a', done: true }], at('2027-01-01'), at('2027-01-28'), at('2027-02-09'))).toMatchObject({ state: 'REACHED', weeks: [] });
  });
});

describe('a child\'s dated goal', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('is set for a class topic and a sensible date, seen by the parent and can be removed', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 6 } });
    const url = '/v1/device/learn/target';
    const inDays = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
    const put = (body: object) => ctx.http().put(url).set(f.deviceAuth).send({ subject: 'math', topic: 'Ratios', by: inDays(60), ...body });

    expect((await ctx.http().get(url).set(f.deviceAuth).expect(200)).body.target).toBeNull();
    await put({ topic: 'Flying' }).expect(400);
    await put({ by: inDays(2) }).expect(400);
    await put({ by: inDays(500) }).expect(400);
    await put({ by: 'March' }).expect(400);
    const made = (await put({}).expect(200)).body.target;
    expect(made).toMatchObject({ topic: 'Ratios', state: 'GOING', done: 0 });
    expect(made.weeks.length).toBeGreaterThan(7);

    const seen = (await ctx.http().get(`/v1/children/${f.child.id}/learn/dashboard`).set(auth(f.parent.token)).expect(200)).body.target;
    expect(seen.topic).toBe('Ratios');
    await ctx.http().delete(url).set(f.deviceAuth).expect(200);
    expect((await ctx.http().get(url).set(f.deviceAuth).expect(200)).body.target).toBeNull();
  });
});
