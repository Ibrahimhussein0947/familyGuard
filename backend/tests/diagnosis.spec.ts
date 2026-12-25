import { diagnose, SkillAnswer } from '../src/learn/diagnosis';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

const DAY = 86_400_000;
/** "M" and "N" are labelled mistakes, "x" is wrong with no label, "C" is right. Each answer is a new question. */
const answers = (marks: string, days: number[] = []): SkillAnswer[] =>
  [...marks].map((m, i) => ({ correct: m === 'C', mistakeId: m === 'M' || m === 'N' ? m : null, questionId: `q${i}`, day: (days[i] ?? 0) * DAY }));

describe('diagnosis rules', () => {
  const state = (marks: string, days?: number[]) => diagnose(answers(marks, days)).state;

  it('says nothing from fewer than three answers', () => {
    expect(state('MM')).toBe('NOT_ENOUGH');
  });

  it('names a mistake only when it repeats in the last five', () => {
    expect(diagnose(answers('MCM'))).toEqual({ state: 'HAS_MISTAKE', mistakeId: 'M' });
    expect(diagnose(answers('MMNNx')).mistakeId).toBe('N');
    expect(state('MCxCC')).toBe('PRACTISING');
    expect(state('MCCxCM')).toBe('PRACTISING'); // the first M is too old to count
  });

  it('tells plain practice needed from getting there', () => {
    expect(state('xxC')).toBe('NEEDS_PRACTICE');
    expect(state('CCx')).toBe('PRACTISING');
  });

  it('calls a skill learned after three right in a row, and secure only when still right days later', () => {
    expect(state('MMCCC')).toBe('TO_CHECK');
    expect(state('CCCC', [0, 0, 0, 2])).toBe('TO_CHECK');
    expect(state('CCCC', [0, 0, 0, 3])).toBe('SECURE');
    expect(state('CCCx', [0, 0, 0, 3])).toBe('PRACTISING');
  });

  it('does not count one question answered three times as learned', () => {
    expect(diagnose(answers('CCC').map((a) => ({ ...a, questionId: 'same' }))).state).toBe('PRACTISING');
  });
});

describe('recording skill results from practice', () => {
  let ctx: Ctx;
  const two = process.env.ADMIN_TWO_STEP;
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx(); });
  afterAll(async () => { process.env.ADMIN_TWO_STEP = two; await destroyCtx(ctx); });

  it('records the mistake behind the choice the child picked, wherever it was shuffled to', async () => {
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    const admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
    const post = (path: string, body: object, code = 201) => ctx.http().post(`/v1/admin/learning/${path}`).set(admin).send(body).expect(code);

    const topic = `Diag ${Date.now()}`;
    const skillId = (await post('skills', { grade: 7, subject: 'math', topic, code: `D${Date.now() % 1e9}`, name: { en: 'Adding fractions' }, needs: [] })).body.id;
    const text = { en: 'Adds the bottom numbers' };
    const mistakeId = (await post(`skills/${skillId}/mistakes`, { code: 'M1', description: text, pupilHint: text, parentAdvice: text })).body.id;
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const id = (await post('questions', { grade: 7, subject: 'math', topic, language: 'en', difficulty: 'EASY', type: 'MULTIPLE_CHOICE', text: `Question ${i}`, options: [`right${i}`, `bottom${i}`, `other${i}`, `more${i}`], answerIndex: 0, explanation: 'Why.' })).body.id;
      await post(`questions/${id}/review`, { status: 'APPROVED' }, 200);
      await ctx.http().put(`/v1/admin/learning/questions/${id}/labels`).set(admin).send({ skillId, optionMistakes: ['', mistakeId, '', ''] }).expect(200);
      ids.push(id);
    }

    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 7 }).expect(200);
    /** Takes a set and picks the choice starting with `pick` in every question. */
    const practise = async (pick: string) => {
      const set = (await ctx.http().post('/v1/device/learn/practice').set(f.deviceAuth).send({ subject: 'math', topic, language: 'en' }).expect(201)).body;
      expect(JSON.stringify(set)).not.toContain(mistakeId); // the phone never gets the labels
      const given = set.questions.map((q: { options: string[] }) => q.options.findIndex((o) => o.startsWith(pick)));
      await ctx.http().post(`/v1/device/learn/practice/${set.id}/answers`).set(f.deviceAuth).send({ answers: given }).expect(200);
    };
    const results = () => ctx.prisma.skillResult.findMany({ where: { childId: f.child.id } });

    await practise('bottom'); // the skill is not approved yet, so nothing may be said about the child
    expect(await results()).toEqual([]);

    await post(`skills/${skillId}/review`, { status: 'APPROVED' }, 200);
    await practise('bottom');
    expect((await results()).map((r) => [r.correct, r.mistakeId])).toEqual(Array(5).fill([false, mistakeId]));
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    await practise('other');
    expect((await results()).map((r) => [r.correct, r.mistakeId])).toEqual(Array(5).fill([false, null]));
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    await practise('right');
    expect((await results()).map((r) => [r.correct, r.mistakeId])).toEqual(Array(5).fill([true, null]));

    await ctx.prisma.learningQuestion.deleteMany({ where: { id: { in: ids } } });
    await ctx.prisma.skill.delete({ where: { id: skillId } });
  });
});
