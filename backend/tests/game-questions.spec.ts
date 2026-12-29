import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

describe('questions for the games', () => {
  it('sends only approved, live questions for the child\'s class, and nothing when Learn is off', async () => {
    const f = await familyWithDevice(ctx);
    const get = () => ctx.http().get('/v1/device/learn/game-questions').set(f.deviceAuth);
    expect((await get().expect(200)).body).toEqual({ grade: null, questions: [], passages: [] });

    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 11 } });
    const topic = `games-${f.child.id}`;
    const row = { grade: 11, subject: 'physics', topic, difficulty: 'EASY', type: 'MULTIPLE_CHOICE', text: 'q', options: ['a', 'b'], answerIndex: 1, explanation: 'why', status: 'APPROVED', createdBy: f.parent.userId };
    await ctx.prisma.learningQuestion.createMany({ data: [
      { ...row, text: 'good' },
      { ...row, text: 'draft', status: 'DRAFT' },
      { ...row, text: 'hidden', live: false },
      { ...row, text: 'other class', grade: 9 },
      { ...row, text: 'broken', answerIndex: 5 },
    ] });
    const body = (await get().expect(200)).body;
    expect(body.grade).toBe(11);
    expect(body.questions.filter((q: { topic: string }) => q.topic === topic).map((q: { text: string }) => q.text)).toEqual(['good']);

    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { learnEnabled: false } });
    await get().expect(409);
    await ctx.prisma.learningQuestion.deleteMany({ where: { topic } });
    await ctx.http().get('/v1/device/learn/game-questions').set(auth(f.parent.token)).expect(401);
  });
});
