import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('physics, chemistry and biology', () => {
  let ctx: Ctx;
  const topic = `Newton test ${Date.now()}`;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => {
    await ctx.prisma.learningQuestion.deleteMany({ where: { topic } });
    await destroyCtx(ctx);
  });

  it('opens a separate science to children only once it has approved questions', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    const home = async () => (await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 7 }).expect(200)).body;
    const before = await home();
    expect(before.topics.physics ?? []).not.toContain(topic);
    expect(before.subjects.map((s: { subject: string }) => s.subject)).toEqual(['math', 'english', 'science']);
    await ctx.prisma.learningQuestion.createMany({
      data: [1, 2, 3, 4, 5].map((n) => ({ grade: 7, subject: 'physics', topic, language: 'en', text: `Question ${n} about force?`, options: ['a', 'b', 'c', 'd'], answerIndex: 0, explanation: 'Because.', status: 'APPROVED', type: 'MULTIPLE_CHOICE', difficulty: 'EASY', createdBy: f.parent.userId })),
    });
    expect((await home()).topics.physics).toContain(topic);
    const set = (await ctx.http().post('/v1/device/learn/practice').set(f.deviceAuth).send({ subject: 'physics', topic, language: 'en' }).expect(201)).body;
    expect(set.questions).toHaveLength(5);
  });
});
