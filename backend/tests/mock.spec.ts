import { TextWriter } from '../src/ai/claude.client';
import { AI_CLIENT } from '../src/ai/claude.client';
import { likePaper, parseSimilar } from '../src/learn/mock';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

const q = (text: string, topic: string, difficulty = 'EASY', type = 'MULTIPLE_CHOICE') => ({ text, topic, difficulty, type });

describe('an exam shaped like a past paper', () => {
  it('matches topic, kind and difficulty, never repeats the paper and leaves a missing topic short', () => {
    const paper = [q('old 1', 'Algebra', 'HARD'), q('old 2', 'Algebra', 'EASY'), q('old 3', 'Angles')];
    const pool = [q('old 1', 'Algebra', 'HARD'), q('new easy', 'Algebra', 'EASY'), q('new hard', 'Algebra', 'HARD'), q('other', 'Graphs')];
    expect(likePaper(paper, pool).map((x) => x.text)).toEqual(['new hard', 'new easy']);
  });

  it('keeps only well formed new questions from the AI', () => {
    const good = { text: 'New one', type: 'MULTIPLE_CHOICE', options: ['a', 'b', 'c', 'd'], answer: 1, why: 'w', topic: 'Algebra', difficulty: 'EASY' };
    const list = [good, { ...good, text: 'Copied' }, { ...good, text: 'x', answer: 4 }, { ...good, text: 'y', topic: 'Invented' }, { ...good }];
    expect(parseSimilar(JSON.stringify(list), ['Algebra'], ['copied']).map((x) => x.text)).toEqual(['New one']);
    expect(parseSimilar('sorry', ['Algebra'], [])).toEqual([]);
  });
});

describe('past paper to student exam', () => {
  let ctx: Ctx;
  const two = process.env.ADMIN_TWO_STEP;
  const run = `Pattern ${Date.now()}`;
  const made = Array.from({ length: 6 }, (_, i) => ({ text: `${run} new ${i}`, type: 'MULTIPLE_CHOICE', options: ['right', 'b', 'c', 'd'], answer: 0, why: 'w', topic: 'Ratios', difficulty: 'MEDIUM' }));
  const ai: TextWriter = { model: 'fake', write: async () => JSON.stringify(made) };
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai)); });
  afterAll(async () => {
    await ctx.prisma.learningQuestion.deleteMany({ where: { OR: [{ text: { startsWith: run } }, { source: { contains: run } }] } });
    await ctx.prisma.eduResource.deleteMany({ where: { title: run } });
    process.env.ADMIN_TWO_STEP = two;
    await destroyCtx(ctx);
  });

  it('writes drafts from the paper, and gives pupils an exam only from approved ones', async () => {
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    const admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 6 } });
    const by = f.child.id;
    const paper = await ctx.prisma.eduResource.create({
      data: { title: run, country: 'Ethiopia', curriculum: 'c', grade: 6, subject: 'math', category: 'EXAM_PREVIOUS', examYear: 2025, rights: 'OWNED', language: 'en', status: 'PUBLISHED', groupId: by, version: 1, fileName: 'p.txt', mime: 'text/plain', size: 1, sha256: run, uploadedBy: by },
    });
    for (let i = 0; i < 6; i++) {
      await ctx.prisma.learningQuestion.create({ data: { resourceId: paper.id, grade: 6, subject: 'math', topic: 'Ratios', difficulty: 'MEDIUM', type: 'MULTIPLE_CHOICE', text: `${run} old ${i}`, options: ['right', 'b'], answerIndex: 0, explanation: 'w', status: 'APPROVED', createdBy: by } });
    }
    const start = () => ctx.http().post('/v1/device/learn/exams/like-past').set(f.deviceAuth).send({ subject: 'math', language: 'en' });
    await start().expect(503); // only the paper itself exists so far

    expect((await ctx.http().post(`/v1/admin/dataset/resources/${paper.id}/similar-questions`).set(admin).expect(200)).body).toEqual({ added: 6 });
    await start().expect(503); // drafts never reach a pupil
    await ctx.prisma.learningQuestion.updateMany({ where: { text: { startsWith: `${run} new` } }, data: { status: 'APPROVED' } });
    const exam = (await start().expect(201)).body;
    expect(exam).toMatchObject({ title: `Like ${run}`, mode: 'MOCK', wanted: 6 });
    expect(exam.questions.map((x: { text: string }) => x.text).sort()).toEqual(made.map((x) => x.text).sort());
    await ctx.http().post(`/v1/device/learn/exams/${exam.id}/submit`).set(f.deviceAuth).send({ answers: [] }).expect(200);
  });
});
