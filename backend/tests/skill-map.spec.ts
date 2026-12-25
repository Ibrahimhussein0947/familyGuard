import { auth, createCtx, Ctx, destroyCtx, PASSWORD, registerParent } from './helpers';

describe('skills and mistakes', () => {
  let ctx: Ctx;
  const two = process.env.ADMIN_TWO_STEP;
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx(); });
  afterAll(async () => { process.env.ADMIN_TWO_STEP = two; await destroyCtx(ctx); });

  const staff = async (role: 'ADMIN' | 'EDUCATION_ADMIN' | 'CONTENT_REVIEWER' = 'ADMIN') => {
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role } });
    return auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
  };
  let n = 0;
  const skill = (needs: string[] = []) => ({ grade: 5, subject: 'math', topic: 'Fractions', code: `T${Date.now() % 1e8}${n++}`, name: { en: 'Adding fractions' }, needs });
  const mistake = { code: 'M1', description: { en: 'Adds the bottom numbers' }, pupilHint: { en: 'Make the bottom numbers the same.' }, parentAdvice: { en: 'Cut a bread into halves.' } };
  const question = { grade: 5, subject: 'math', topic: 'Fractions', language: 'en', difficulty: 'EASY', type: 'MULTIPLE_CHOICE', text: '1/2 + 1/3 = ?', options: ['5/6', '2/5', '2/3'], answerIndex: 0, explanation: 'Use sixths.' };

  it('keeps the skill map free of circles and waits for review after every change', async () => {
    const admin = await staff();
    const author = await staff('EDUCATION_ADMIN');
    const add = async (needs: string[]) => (await ctx.http().post('/v1/admin/learning/skills').set(author).send(skill(needs)).expect(201)).body.id as string;
    const a = await add([]);
    const b = await add([a]);
    const c = await add([b]);
    await ctx.http().put(`/v1/admin/learning/skills/${a}`).set(author).send(skill([c])).expect(400);
    await ctx.http().put(`/v1/admin/learning/skills/${a}`).set(author).send(skill([a])).expect(400);
    await ctx.http().post(`/v1/admin/learning/skills/${a}/review`).set(author).send({ status: 'APPROVED' }).expect(403);
    await ctx.http().post(`/v1/admin/learning/skills/${a}/review`).set(admin).send({ status: 'APPROVED' }).expect(200);
    await ctx.http().post(`/v1/admin/learning/skills/${a}/mistakes`).set(author).send(mistake).expect(201);
    await ctx.http().post(`/v1/admin/learning/skills/${a}/mistakes`).set(author).send(mistake).expect(409);
    await ctx.http().post(`/v1/admin/learning/skills/${a}/mistakes`).set(author).send({ ...mistake, code: 'M2', pupilHint: {} }).expect(400);
    const listed = (await ctx.http().get('/v1/admin/learning/skills').set(author).expect(200)).body.find((s: { id: string }) => s.id === a);
    expect(listed.status).toBe('DRAFT');
    expect(listed.mistakes).toHaveLength(1);
    await ctx.prisma.skill.deleteMany({ where: { id: { in: [a, b, c] } } });
  });

  it('labels wrong options, and drops labels when the question changes under them', async () => {
    const admin = await staff();
    const sid = (await ctx.http().post('/v1/admin/learning/skills').set(admin).send(skill()).expect(201)).body.id;
    const mid = (await ctx.http().post(`/v1/admin/learning/skills/${sid}/mistakes`).set(admin).send(mistake).expect(201)).body.id;
    const qid = (await ctx.http().post('/v1/admin/learning/questions').set(admin).send(question).expect(201)).body.id;
    await ctx.http().post(`/v1/admin/learning/questions/${qid}/review`).set(admin).send({ status: 'APPROVED' }).expect(200);
    const label = (optionMistakes: string[]) => ctx.http().put(`/v1/admin/learning/questions/${qid}/labels`).set(admin).send({ skillId: sid, optionMistakes });
    const read = () => ctx.prisma.learningQuestion.findUniqueOrThrow({ where: { id: qid } });

    await label([mid, '', '']).expect(400); // on the right answer
    await label(['', mid]).expect(400); // one short
    await label(['', 'not-a-mistake', '']).expect(400);
    await label(['', mid, '']).expect(200);
    expect(await read()).toMatchObject({ status: 'APPROVED', skillId: sid, optionMistakes: ['', mid, ''] });

    await ctx.http().put(`/v1/admin/learning/questions/${qid}`).set(admin).send({ ...question, explanation: 'A new explanation.' }).expect(200);
    expect((await read()).optionMistakes).toEqual(['', mid, '']); // same options, same labels
    await ctx.http().put(`/v1/admin/learning/questions/${qid}`).set(admin).send({ ...question, options: ['5/6', '2/3', '2/5'] }).expect(200);
    expect(await read()).toMatchObject({ skillId: sid, optionMistakes: [] });

    await label(['', '', mid]).expect(200);
    await ctx.http().delete(`/v1/admin/learning/mistakes/${mid}`).set(admin).expect(200);
    expect((await read()).optionMistakes).toEqual(['', '', '']);
    await ctx.http().put(`/v1/admin/learning/questions/${qid}`).set(admin).send({ ...question, grade: 6 }).expect(200);
    expect(await read()).toMatchObject({ skillId: null, optionMistakes: [] });

    await ctx.prisma.learningQuestion.delete({ where: { id: qid } });
    await ctx.prisma.skill.delete({ where: { id: sid } });
  });
});
