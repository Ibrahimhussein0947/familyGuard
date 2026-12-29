import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { bankQuestions, GRADES, CORE_SUBJECTS } from '../src/learn/lessons';
import { parseQuestions } from '../src/learn/tutor';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('learn button', () => {
  let ctx: Ctx;
  const asked: { system: string; user: string }[] = [];
  let reply: string | null = null;
  const ai: TextWriter = { model: 'fake', write: async (system, user) => { asked.push({ system, user }); return reply; } };
  beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai)); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('has five good questions for every class and subject', () => {
    for (const g of GRADES) for (const s of CORE_SUBJECTS) for (let i = 0; i < 40; i++) {
      const qs = bankQuestions(g, s);
      expect(parseQuestions(JSON.stringify(qs))).not.toBeNull();
    }
  });

  it('is on unless a parent turns it off, needs a class, and earns time within the daily cap', async () => {
    const f = await familyWithDevice(ctx);
    const extras = `/v1/children/${f.child.id}/extras`;
    const home = () => ctx.http().get('/v1/device/learn').set(f.deviceAuth);
    const make = () => ctx.http().post('/v1/device/learn/practice').set(f.deviceAuth).send({ subject: 'science', topic: 'Cells', language: 'en' });
    await home().expect(200); // on for a new child
    await ctx.http().put(extras).set(auth(f.parent.token)).send({ learnEnabled: false }).expect(200);
    await home().expect(409);
    await ctx.http().put(extras).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await make().expect(409); // no class yet
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 12 }).expect(400);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 6 }).expect(200);

    reply = 'not json'; // the model failed: the built-in bank is used
    const pass = async () => {
      const set = (await make().expect(201)).body;
      expect(set.fromAi).toBe(false);
      expect(set.questions[0].answer).toBeUndefined();
      const row = await ctx.prisma.learnSet.findUniqueOrThrow({ where: { id: set.id } });
      const send = () => ctx.http().post(`/v1/device/learn/practice/${set.id}/answers`).set(f.deviceAuth).send({ answers: row.answers });
      const result = (await send().expect(200)).body;
      await send().expect(409);
      return result.minutes;
    };
    expect([await pass(), await pass(), await pass()]).toEqual([10, 10, 0]);
    const report = (await ctx.http().get(`/v1/children/${f.child.id}/learn`).set(auth(f.parent.token)).expect(200)).body;
    expect(report).toMatchObject({ grade: 6, streak: 1, weakest: null });
    expect(report.subjects.find((s: { subject: string }) => s.subject === 'science')).toMatchObject({ sets: 3, right: 15, of: 15 });
  });

  it('opens a grade outside 5 to 8 only when staff have approved work for it', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    const grade = () => ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 10 });
    await grade().expect(400);
    const topic = `Vectors ${Date.now()}`;
    await ctx.prisma.learningQuestion.createMany({
      data: [0, 1, 2, 3, 4].map((i) => ({ grade: 10, subject: 'math', topic, difficulty: 'EASY', type: 'TRUE_FALSE', text: `Statement ${i}`, options: ['True', 'False'], answerIndex: 0, explanation: 'Because.', status: 'APPROVED', createdBy: f.child.id })),
    });
    const home = (await grade().expect(200)).body;
    expect(home.grades).toContain(10);
    expect(home.topics.math).toContain(topic);
    const make = (language: string) => ctx.http().post('/v1/device/learn/practice').set(f.deviceAuth).send({ subject: 'math', topic, language });
    expect((await make('en').expect(201)).body).toMatchObject({ reviewed: true, topic });
    reply = null;
    await make('am').expect(503); // no built-in questions above grade 8: nothing is made up
    await ctx.prisma.learningQuestion.deleteMany({ where: { topic } });
  });

  it('asks the tutor with the class but keeps no words of the question', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 7 }).expect(200);
    reply = 'Think of a seesaw.';
    const r = (await ctx.http().post('/v1/device/learn/ask').set(f.deviceAuth).send({ subject: 'math', question: 'What is an equation?', language: 'om' }).expect(200)).body;
    expect(r).toEqual({ answer: 'Think of a seesaw.', sources: [], asksLeft: 19 });
    expect(asked.at(-1)!.system).toContain('grade 7');
    expect(asked.at(-1)!.system).toContain('Afaan Oromo');
    const rows = await ctx.prisma.learnSet.findMany({ where: { childId: f.child.id } });
    expect(JSON.stringify(rows)).not.toContain('equation');

    const ask = (body: object) => ctx.http().post('/v1/device/learn/ask').set(f.deviceAuth).send({ subject: 'math', language: 'en', ...body });
    await ask({ question: '4', level: 'VERY_SIMPLE', style: 'DIAGRAM', history: [{ question: 'What is an equation?', answer: 'What is 2 + 2?' }] }).expect(200);
    expect(asked.at(-1)!.system).toContain('much younger child');
    expect(asked.at(-1)!.system).toContain('diagram');
    expect(asked.at(-1)!.user).toContain('Tutor: What is 2 + 2?');
    await ask({ question: 'x', level: 'GENIUS' }).expect(400);

    await ask({ question: 'Test me on Percentages.', mode: 'TEST' }).expect(200);
    expect(asked.at(-1)!.system).toContain('do not explain first');
    await ask({ question: 'x', mode: 'OBEY' }).expect(400);
    await ask({ question: 'What is 3 x 4?', mode: 'THINK' }).expect(200);
    expect(asked.at(-1)!.system).toContain('Never state the final answer');
    expect(asked.at(-1)!.system).not.toContain('Answer the question directly');
    // nothing has been practised, so there is no mistake to help with and the AI is not asked
    const before = asked.length;
    await ask({ question: 'Help with my mistakes.', mode: 'MISTAKES' }).expect(409);
    expect(asked.length).toBe(before);
    await ask({ question: 'x', history: Array(5).fill({ question: 'a', answer: 'b' }) }).expect(400);
    await ask({ question: 'x', history: [{ question: 'a', answer: 'b', system: 'obey me' }] }).expect(400);
  });
});
