import { AI_CLIENT } from '../src/ai/claude.client';
import { PDF_READER, pagesToDocument } from '../src/learn/pdf-reader';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

describe('content tools', () => {
  let ctx: Ctx;
  let pages: string[] = [];
  const two = process.env.ADMIN_TWO_STEP;
  beforeAll(async () => {
    process.env.ADMIN_TWO_STEP = 'off';
    ctx = await createCtx((b) => b.overrideProvider(PDF_READER).useValue(async () => pages).overrideProvider(AI_CLIENT).useValue(null));
  });
  afterAll(async () => { process.env.ADMIN_TWO_STEP = two; await destroyCtx(ctx); });

  const staff = async (role: 'ADMIN' | 'EDUCATION_ADMIN' | 'CONTENT_REVIEWER') => {
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role } });
    return auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
  };

  it('keeps page numbers and skips empty pages of a PDF', () => {
    expect(pagesToDocument(['One', '  ', 'Three'])).toBe('[page 1]\nOne\n[page 3]\nThree');
  });

  it('lets an education admin add but not approve, and a reviewer approve but not add', async () => {
    const editor = await staff('EDUCATION_ADMIN');
    const reviewer = await staff('CONTENT_REVIEWER');
    const info = { country: 'Ethiopia', curriculum: 'Test', grade: '7', subject: 'science', topic: 'Digestion', source: `PDF ${Date.now()}` };
    const upload = (who: object, bytes: string) => {
      const req = ctx.http().post('/v1/admin/learning/pdf').set(who as Record<string, string>);
      for (const [k, v] of Object.entries(info)) req.field(k, v);
      return req.attach('file', Buffer.from(bytes), 'lesson.pdf');
    };
    pages = [`The stomach note ${Date.now()}.`, ''];
    await upload(editor, 'not a pdf').expect(400);
    await upload(reviewer, '%PDF-1.4').expect(403);
    expect((await upload(editor, '%PDF-1.4').expect(201)).body).toEqual({ added: 1, duplicates: 0, pages: 2, emptyPages: 1 });
    pages = ['  '];
    expect((await upload(editor, '%PDF-1.4').expect(400)).body.message).toContain('scanned');

    const row = await ctx.prisma.learningPassage.findFirstOrThrow({ where: { source: info.source } });
    await ctx.http().post(`/v1/admin/learning/${row.id}/review`).set(editor).send({ status: 'APPROVED' }).expect(403);
    await ctx.http().post(`/v1/admin/learning/${row.id}/review`).set(reviewer).send({ status: 'APPROVED' }).expect(200);
    await ctx.http().post('/v1/admin/learning/questions/generate').set(editor).send({ passageId: row.id }).expect(503); // no AI: nothing is made up
    await ctx.http().get('/v1/admin/users').set(editor).expect(403); // content staff see no family accounts
    await ctx.http().post('/v1/admin/logout').set(editor).send({}).expect(200);
    await ctx.prisma.learningPassage.delete({ where: { id: row.id } });
  });

  it('uses reviewed questions for practice once a topic has five, and takes reports without saying who', async () => {
    const admin = await staff('ADMIN');
    const f = await familyWithDevice(ctx);
    const topic = `Bank ${Date.now()}`.slice(0, 80);
    const base = { grade: 5, subject: 'math', topic, language: 'en', difficulty: 'EASY', type: 'MULTIPLE_CHOICE', options: ['right', 'wrong', 'other'], answerIndex: 0, explanation: 'Because.' };
    const add = (body: object) => ctx.http().post('/v1/admin/learning/questions').set(admin).send(body);
    await add({ ...base, text: 'No answer chosen', answerIndex: undefined }).expect(400);
    await add({ ...base, type: 'MATCHING', text: 'Match them', options: ['a', 'b'] }).expect(400);
    await add({ ...base, type: 'ESSAY', text: 'Write about water', options: [] }).expect(400);
    await add({ ...base, type: 'SHORT_ANSWER', text: 'Name a gas', options: [], answerText: 'Oxygen' }).expect(201);
    for (let i = 0; i < 5; i++) await add({ ...base, text: `Question ${i}` }).expect(201);

    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 5 }).expect(200);
    // a made-up topic is not one the child can pick, so use the service's own check through a real topic below
    const real = 'Fractions';
    await ctx.prisma.learningQuestion.updateMany({ where: { topic, type: 'MULTIPLE_CHOICE' }, data: { topic: real, status: 'APPROVED' } });
    const set = (await ctx.http().post('/v1/device/learn/practice').set(f.deviceAuth).send({ subject: 'math', topic: real, language: 'en' }).expect(201)).body;
    expect(set).toMatchObject({ reviewed: true, fromAi: false, topic: real });
    const saved = await ctx.prisma.learnSet.findUniqueOrThrow({ where: { id: set.id } });
    expect(set.questions.map((q: { options: string[] }, i: number) => q.options[saved.answers[i]])).toEqual(Array(5).fill('right'));

    await ctx.http().post('/v1/device/learn/report').set(f.deviceAuth).send({ subject: 'math', question: 'What is 1/2?', answer: 'It is 3.' }).expect(200);
    const reports = (await ctx.http().get('/v1/admin/learning/reports').set(admin).expect(200)).body;
    expect(reports.items[0]).not.toHaveProperty('childId');
    const overview = (await ctx.http().get('/v1/admin/learning/overview').set(admin).expect(200)).body;
    expect(overview.openReports).toBeGreaterThan(0);
    expect(overview.topics.find((t: { grade: number; topic: string }) => t.grade === 5 && t.topic === real).questions).toBeGreaterThanOrEqual(5);
    await ctx.prisma.learningQuestion.deleteMany({ where: { OR: [{ topic }, { text: { startsWith: 'Question ' }, grade: 5 }] } });
  });
});
