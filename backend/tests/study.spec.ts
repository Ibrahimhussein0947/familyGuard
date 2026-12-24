import { AI_CLIENT } from '../src/ai/claude.client';
import { fromBankRow, mark, paper } from '../src/learn/marking';
import { tasksPerDay, TopicState, weekPlan } from '../src/learn/planner';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

const row = { topic: 'T', text: 'Q', explanation: 'W', options: [] as string[], answerIndex: null as number | null, answerText: null as string | null };

describe('marking', () => {
  it('marks every type and never sends the answers to the phone', () => {
    const m = fromBankRow({ ...row, type: 'MATCHING', options: ['cow = calf', 'dog = puppy'] });
    expect(mark(m, { pairs: ['calf', 'puppy'] })).toBe(true);
    expect(mark(m, { pairs: ['puppy', 'calf'] })).toBe(false);
    const s = fromBankRow({ ...row, type: 'SHORT_ANSWER', answerText: 'Oxygen | O2' });
    expect([mark(s, { text: ' oxygen. ' }), mark(s, { text: 'O2' }), mark(s, { text: 'air' }), mark(s, undefined)]).toEqual([true, true, false, false]);
    expect(mark(fromBankRow({ ...row, type: 'ESSAY', answerText: 'guide' }), { text: 'x' })).toBeNull();
    expect(JSON.stringify(paper([m, s]))).not.toMatch(/Oxygen|"pairs"|"accept"|"answer"/);
  });
});

describe('planner', () => {
  const today = Date.parse('2026-03-02');
  const topics = { math: ['A', 'B', 'C'], english: ['D'], science: ['E'] };
  const state = (topic: string, percent: number, level: string, ago: number): TopicState => ({ subject: 'math', topic, percent, level, sets: 2, last: today - ago * 86_400_000 });

  it('brings weak work back soon, strong work later, and stays realistic', () => {
    expect([tasksPerDay(15), tasksPerDay(45), tasksPerDay(120)]).toEqual([1, 3, 4]);
    const week = weekPlan(today, 30, [], topics, [state('A', 40, 'NEEDS_PRACTICE', 1), state('B', 100, 'STRONG', 1)]);
    expect(week[0].tasks[0]).toEqual({ subject: 'math', topic: 'A', why: 'WEAK' });
    expect(week[0].tasks.some((t) => t.topic === 'B')).toBe(false);
    expect(week.findIndex((d) => d.tasks.some((t) => t.topic === 'B'))).toBeGreaterThan(3);
    expect(week.every((d) => d.tasks.length <= 2)).toBe(true);
  });

  it('puts a subject with an exam coming first', () => {
    const week = weekPlan(today, 15, [{ subject: 'science', date: '2026-03-09' }], topics, []);
    expect(week[0].tasks[0]).toEqual({ subject: 'science', topic: 'E', why: 'EXAM' });
  });
});

describe('exams and plan', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(null)); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('sets a timed exam, marks it once, awards achievements and plans the week', async () => {
    const f = await familyWithDevice(ctx);
    const mine = auth(f.parent.token);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(mine).send({ learnEnabled: true }).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 6 }).expect(200);
    const start = (body: object) => ctx.http().post('/v1/device/learn/exams').set(f.deviceAuth).send({ subject: 'math', length: 10, language: 'en', ...body });
    await start({ topic: 'Ratios' }).expect(503); // no reviewed questions for one topic
    await start({ length: 7 }).expect(400);
    const exam = (await start({}).expect(201)).body;
    expect(exam.questions).toHaveLength(10);
    expect(exam.seconds).toBe(900);
    expect(exam.questions[0].answer).toBeUndefined();
    const stored = await ctx.prisma.learnExam.findUniqueOrThrow({ where: { id: exam.id } });
    const answers = (stored.questions as { answer: number }[]).map((q) => ({ choice: q.answer }));
    const submit = () => ctx.http().post(`/v1/device/learn/exams/${exam.id}/submit`).set(f.deviceAuth).send({ answers });
    const result = (await submit().expect(200)).body;
    expect(result).toMatchObject({ score: 10, outOf: 10, late: false });
    expect(result.newBadges).toEqual(expect.arrayContaining(['FIRST_EXAM', 'EXAM_80']));
    await submit().expect(409);

    const put = (body: object) => ctx.http().put('/v1/device/learn/plan').set(f.deviceAuth).send(body);
    await put({ minutesPerDay: 30, exams: [{ subject: 'math', date: '2020-01-01' }] }).expect(400);
    const soon = new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10);
    const plan = (await put({ minutesPerDay: 30, exams: [{ subject: 'science', date: soon }] }).expect(200)).body;
    expect(plan.days).toHaveLength(7);
    expect(plan.days[0].tasks[0]).toMatchObject({ subject: 'science', why: 'EXAM', done: false });

    const d = (await ctx.http().get(`/v1/children/${f.child.id}/learn/dashboard`).set(mine).expect(200)).body;
    expect(d.exams[0]).toMatchObject({ subject: 'math', score: 10, outOf: 10 });
    expect(d.upcomingExams).toEqual([{ subject: 'science', date: soon }]);
    expect(d.badges).toContain('FIRST_EXAM');
    expect(d.overview.daysStudied).toBe(1);
  });
});
