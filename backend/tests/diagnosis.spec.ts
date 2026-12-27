import { checkPick, diagnose, nextSkill, Progress, SkillAnswer, SkillState, understanding } from '../src/learn/diagnosis';
import { topicReport } from '../src/learn/marking';
import { learningPath } from '../src/learn/planner';
import { bestMethod, Row } from '../src/learn/study-method';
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

describe('understanding, first check and report', () => {
  it('does not call a skill secure from one sitting', () => {
    expect(understanding(diagnose(answers('CCC')).state)).toBe('LEARNED');
    expect(understanding(diagnose(answers('CCCC', [0, 0, 0, 3])).state)).toBe('SECURE');
    expect(understanding(diagnose(answers('CC')).state)).toBeNull();
    expect(understanding(diagnose(answers('MMC')).state)).toBe('LEARNING');
  });

  it('asks up to three questions a skill, the least known skills first', () => {
    const questions = ['a', 'a', 'a', 'a', 'b', 'b'].map((skillId, n) => ({ skillId, n }));
    const picked = checkPick([{ id: 'a', position: 1 }, { id: 'b', position: 2 }], new Map([['a', 5]]), questions);
    expect(picked.map((q) => q.skillId)).toEqual(['b', 'b', 'a', 'a', 'a']);
  });

  it('adds up each topic, best first', () => {
    const results = [{ topic: 'A', correct: false }, { topic: 'B', correct: true }, { topic: 'A', correct: true }];
    expect(topicReport(results)).toEqual([{ topic: 'B', correct: 1, of: 1 }, { topic: 'A', correct: 1, of: 2 }]);
  });
});

describe('learning path', () => {
  const t = (topic: string, asked: number, extra: object = {}) => ({ topic, asked, years: asked ? 1 : 0, lessons: 1, questions: 0, level: null, ...extra });

  it('puts the most examined first, keeps the rest, and marks where the pupil is', () => {
    const path = learningPath([t('a', 0), t('b', 2, { level: 'STRONG' }), t('c', 9, { lessons: 0 }), t('d', 2, { questions: 5 })], 5);
    expect(path.map((p) => [p.topic, p.status])).toEqual([['c', 'WAITING'], ['b', 'DONE'], ['d', 'NOW'], ['a', 'LATER']]);
    expect(path[2]).toMatchObject({ lesson: true, practice: true });
  });
});

describe('which way of studying works', () => {
  let at = 0;
  const study = (method: string): Row => ({ kind: 'STUDY', subject: 'math', topic: 'a', correct: null, of: 5, day: 1, at: at++, method });
  const practise = (correct: number): Row => ({ kind: 'PRACTICE', subject: 'math', topic: 'a', correct, of: 5, day: 1, at: at++ });
  const times = (n: number, make: () => Row[]) => Array.from({ length: n }, make).flat();

  it('says nothing until two ways have enough tries and one is clearly ahead', () => {
    const video = times(3, () => [study('LESSON'), study('VIDEO'), practise(5)]);
    expect(bestMethod(video).best).toBeNull();
    expect(bestMethod([...video, ...times(3, () => [study('LESSON'), practise(2)])])).toEqual({
      best: 'VIDEO', scores: [{ method: 'LESSON', tries: 3, percent: 40 }, { method: 'VIDEO', tries: 3, percent: 100 }],
    });
    expect(bestMethod([...video, ...times(3, () => [practise(5)])]).best).toBeNull();
  });

  it('credits a study only to the next practice', () => {
    expect(bestMethod([study('VIDEO'), practise(5), practise(1)]).scores).toEqual([{ method: 'VIDEO', tries: 1, percent: 100 }, { method: 'PRACTICE', tries: 1, percent: 20 }]);
  });
});

describe('what to practise next', () => {
  const skills = [{ id: 'F1', needs: [], position: 1 }, { id: 'F4', needs: ['F1'], position: 4 }, { id: 'F5', needs: ['F4'], position: 5 }];
  const all = new Set(['F1', 'F4', 'F5']);
  const next = (states: Record<string, SkillState>, has = all, today = 0) =>
    nextSkill(skills, new Map(Object.entries(states).map(([id, state]): [string, Progress] => [id, { state, mistakeId: null, last: 0 }])), has, today * DAY);

  it('steps outside the topic only from a skill in it', () => {
    const map = [{ id: 'mult', needs: [], position: 0 }, { id: 'frac', needs: ['mult'], position: 1 }, { id: 'other', needs: [], position: 2 }];
    const progress = (id: string) => new Map<string, Progress>([[id, { state: 'NEEDS_PRACTICE', mistakeId: null, last: 0 }]]);
    const all = new Set(['mult', 'frac', 'other']);
    expect(nextSkill(map, progress('frac'), all, 0, new Set(['frac']))).toBe('mult');
    expect(nextSkill(map, progress('other'), all, 0, new Set(['frac']))).toBeNull(); // another topic's trouble stays there
  });

  it('goes back to the earliest needed skill that is not learned', () => {
    expect(next({ F5: 'HAS_MISTAKE' })).toBe('F1');
    expect(next({ F5: 'HAS_MISTAKE', F1: 'SECURE' })).toBe('F4');
    expect(next({ F5: 'NEEDS_PRACTICE', F4: 'TO_CHECK' })).toBe('F5');
    expect(next({ F5: 'HAS_MISTAKE' }, new Set(['F5']))).toBe('F5'); // nothing to go back to
  });

  it('brings a learned skill back after three days, and otherwise asks for nothing special', () => {
    expect(next({ F1: 'TO_CHECK' }, all, 2)).toBeNull();
    expect(next({ F1: 'TO_CHECK' }, all, 3)).toBe('F1');
    expect(next({ F1: 'SECURE', F4: 'PRACTISING' }, all, 9)).toBeNull();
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
    const text = { en: 'Make the bottom numbers the same.' };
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
      return (await ctx.http().post(`/v1/device/learn/practice/${set.id}/answers`).set(f.deviceAuth).send({ answers: given }).expect(200)).body.review as { why: string }[];
    };
    const results = () => ctx.prisma.skillResult.findMany({ where: { childId: f.child.id } });

    // the skill is not approved yet, so nothing may be said about the child
    expect((await practise('bottom')).map((r) => r.why)).toEqual(Array(5).fill('Why.'));
    expect(await results()).toEqual([]);

    await post(`skills/${skillId}/review`, { status: 'APPROVED' }, 200);
    expect((await practise('bottom')).map((r) => r.why)).toEqual(Array(5).fill(`${text.en} Why.`));
    expect((await results()).map((r) => [r.correct, r.mistakeId])).toEqual(Array(5).fill([false, mistakeId]));
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    await practise('other');
    expect((await results()).map((r) => [r.correct, r.mistakeId])).toEqual(Array(5).fill([false, null]));
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    await practise('right');
    expect((await results()).map((r) => [r.correct, r.mistakeId])).toEqual(Array(5).fill([true, null]));

    // the parent is told only of a repeated mistake, and staff only see totals
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    const told = async () => (await ctx.http().get(`/v1/children/${f.child.id}/learn/dashboard`).set(auth(f.parent.token)).expect(200)).body.mistakes;
    await practise('right');
    expect(await told()).toEqual([]);
    await practise('bottom');
    expect(await told()).toEqual([{ subject: 'math', skill: { en: 'Adding fractions' }, description: text, advice: text }]);
    const counted = (await ctx.http().get('/v1/admin/learning/skills').set(admin).expect(200)).body.find((s: { id: string }) => s.id === skillId);
    expect(counted.mistakes[0]).toMatchObject({ answers: 5, pupils: 1 });
    expect(JSON.stringify(counted)).not.toContain(f.child.id);

    // exams count too: the choices are shuffled again, and an unanswered question is not counted
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    const exam = (await ctx.http().post('/v1/device/learn/exams').set(f.deviceAuth).send({ subject: 'math', topic, length: 5, language: 'en' }).expect(201)).body;
    expect(JSON.stringify(exam)).not.toContain(mistakeId);
    const picks = exam.questions.map((q: { options: string[] }, i: number) => (i === 4 ? {} : { choice: q.options.findIndex((o) => o.startsWith('bottom')) }));
    const handed = (await ctx.http().post(`/v1/device/learn/exams/${exam.id}/submit`).set(f.deviceAuth).send({ answers: picks }).expect(200)).body;
    expect(handed.review.map((r: { why: string }) => r.why)).toEqual([...Array(4).fill(`${text.en} Why.`), 'Why.']);
    expect((await results()).map((r) => [r.correct, r.mistakeId])).toEqual(Array(4).fill([false, mistakeId]));

    // with a repeated mistake in an earlier skill's follower, the next set starts with the skill that is needed first
    const firstId = (await post('skills', { grade: 7, subject: 'math', topic, code: `E${Date.now() % 1e9}`, name: { en: 'Equal fractions' }, needs: [] })).body.id;
    await post(`skills/${firstId}/review`, { status: 'APPROVED' }, 200);
    await ctx.http().put(`/v1/admin/learning/skills/${skillId}`).set(admin).send({ grade: 7, subject: 'math', topic, code: `D2${Date.now() % 1e9}`, name: { en: 'Adding fractions' }, needs: [firstId] }).expect(200);
    await post(`skills/${skillId}/review`, { status: 'APPROVED' }, 200);
    const first = (await post('questions', { grade: 7, subject: 'math', topic, language: 'en', difficulty: 'EASY', type: 'MULTIPLE_CHOICE', text: 'The earlier step', options: ['right', 'bottom'], answerIndex: 0, explanation: 'Why.' })).body.id;
    await post(`questions/${first}/review`, { status: 'APPROVED' }, 200);
    await ctx.http().put(`/v1/admin/learning/questions/${first}/labels`).set(admin).send({ skillId: firstId, optionMistakes: [] }).expect(200);
    ids.push(first);
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    await practise('bottom');
    const again = (await ctx.http().post('/v1/device/learn/practice').set(f.deviceAuth).send({ subject: 'math', topic, language: 'en' }).expect(201)).body;
    expect(again.questions[0].text).toBe('The earlier step');

    // a first check of the subject: a few questions on each skill, then a report; nothing about it is timed
    await ctx.prisma.skillResult.deleteMany({ where: { childId: f.child.id } });
    expect((await ctx.http().get('/v1/device/learn/exams').set(f.deviceAuth).expect(200)).body.checkSubjects).toContain('math');
    const check = (await ctx.http().post('/v1/device/learn/check').set(f.deviceAuth).send({ subject: 'math', language: 'en' }).expect(201)).body;
    expect(check.seconds).toBeNull();
    expect(check.questions).toHaveLength(4); // three of the second skill's five, and the first skill's one
    expect(JSON.stringify(check)).not.toContain(mistakeId);
    const right = check.questions.map((q: { options: string[] }) => ({ choice: q.options.findIndex((o) => o.startsWith('right')) }));
    const report = (await ctx.http().post(`/v1/device/learn/exams/${check.id}/submit`).set(f.deviceAuth).send({ answers: right }).expect(200)).body.report;
    expect(report.topics).toEqual([{ topic, correct: 4, of: 4 }]);
    expect(report.skills).toHaveLength(2); // both have the same place in the list, so in either order
    expect(report.skills).toEqual(expect.arrayContaining([{ name: 'Adding fractions', level: 'LEARNED' }, { name: 'Equal fractions', level: null }]));
    expect(report.mistakes).toEqual([]);
    const seen = (await ctx.http().get(`/v1/children/${f.child.id}/learn/dashboard`).set(auth(f.parent.token)).expect(200)).body;
    expect(seen.understanding).toEqual([{ subject: 'math', skill: { en: 'Adding fractions' }, level: 'LEARNED' }]);

    // the path and its lesson come from approved material only
    const path = (await ctx.http().get('/v1/device/learn/path?subject=math&language=en').set(f.deviceAuth).expect(200)).body;
    expect(path.topics.find((x: { topic: string }) => x.topic === topic)).toMatchObject({ practice: true, lesson: false, asked: 0 });
    expect((await ctx.http().get(`/v1/device/learn/path/lesson?subject=math&topic=${encodeURIComponent(topic)}`).set(f.deviceAuth).expect(200)).body).toEqual({ topic, passages: [], pictures: [], best: null });
    await ctx.http().post('/v1/device/learn/path/studied').set(f.deviceAuth).send({ subject: 'math', topic, method: 'VIDEO' }).expect(200);
    await ctx.http().post('/v1/device/learn/path/studied').set(f.deviceAuth).send({ subject: 'math', topic, method: 'GUESS' }).expect(400);

    await ctx.prisma.learningQuestion.deleteMany({ where: { id: { in: ids } } });
    await ctx.prisma.skill.delete({ where: { id: firstId } });
    await ctx.prisma.skill.delete({ where: { id: skillId } });
  });
});
