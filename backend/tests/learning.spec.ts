import { randomUUID } from 'node:crypto';
import { seedSampleCurriculum } from '../src/learning/sample-curriculum';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';

let ctx: Ctx;
let subjectId: string;
beforeAll(async () => { ctx = await createCtx(); subjectId = await seedSampleCurriculum(ctx.prisma); });
afterAll(async () => { await destroyCtx(ctx); });

const learn = (childId: string, path: string) => `/v1/children/${childId}/learning/${path}`;

async function conceptByName(name: string) {
  return ctx.prisma.learnConcept.findFirstOrThrow({ where: { name, topic: { subjectId } }, include: { questions: true } });
}
/** Answer a question through the API. `right` picks the correct option, otherwise a wrong one. */
async function answer(token: string, childId: string, questionId: string, right: boolean, clientId = randomUUID()) {
  const q = await ctx.prisma.learnQuestion.findUniqueOrThrow({ where: { id: questionId } });
  const chosenIndex = right ? q.correctIndex : (q.correctIndex + 1) % (q.options as string[]).length;
  return ctx.http().post(learn(childId, 'answers')).set(auth(token)).send({ questionId, chosenIndex, clientId, timeMs: 4000 });
}

/** Await an answer request and require HTTP 200. */
const ok = async (p: Promise<{ status: number; body: any }>) => { const r = await p; expect(r.status).toBe(200); return r; };

describe('curriculum browsing', () => {
  it('lists subjects and shows topics, concepts and prerequisite edges', async () => {
    const f = await familyWithDevice(ctx);
    const list = (await ctx.http().get('/v1/learning/subjects').set(auth(f.parent.token)).expect(200)).body;
    expect(list.some((s: { id: string }) => s.id === subjectId)).toBe(true);
    const s = (await ctx.http().get(`/v1/learning/subjects/${subjectId}`).set(auth(f.parent.token)).expect(200)).body;
    expect(s.topics.map((t: { name: string }) => t.name)).toEqual(['Linear equations', 'Quadratic equations']);
    const two = s.topics[0].concepts.find((c: { name: string }) => c.name === 'Two-step equations');
    const one = s.topics[0].concepts.find((c: { name: string }) => c.name === 'One-step equations');
    expect(two.requires).toEqual([one.id]);
  });
  it('needs a login', async () => { await ctx.http().get('/v1/learning/subjects').expect(401); });
});

describe('answering and mastery', () => {
  it('the first recommendation is a concept with no prerequisites, and the question does not reveal the answer', async () => {
    const f = await familyWithDevice(ctx);
    const n = (await ctx.http().get(learn(f.child.id, `subjects/${subjectId}/next`)).set(auth(f.parent.token)).expect(200)).body;
    const one = await conceptByName('One-step equations');
    expect(n.kind).toBe('START'); expect(n.conceptId).toBe(one.id);
    expect(n.reason).toMatch(/One-step equations/);
    expect(n.question.options.length).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(n)).not.toMatch(/correctIndex|explanation/);
  });

  it('a correct answer returns feedback and raises mastery; a wrong one lowers it', async () => {
    const f = await familyWithDevice(ctx);
    const one = await conceptByName('One-step equations');
    const good = (await ok(answer(f.parent.token, f.child.id, one.questions[0].id, true))).body;
    expect(good.isCorrect).toBe(true); expect(good.explanation).toBeTruthy();
    expect(good.mastery.p).toBeCloseTo(0.71, 2); expect(good.mastery.evidence).toBe(1); expect(good.mastery.mastered).toBe(false);
    const bad = (await ok(answer(f.parent.token, f.child.id, one.questions[1].id, false))).body;
    expect(bad.isCorrect).toBe(false); expect(bad.correctIndex).toBeGreaterThanOrEqual(0);
    expect(bad.mastery.p).toBeLessThan(good.mastery.p); expect(bad.mastery.evidence).toBe(2);
  });

  it('retrying the same clientId counts once: no duplicate response, no second mastery update', async () => {
    const f = await familyWithDevice(ctx);
    const one = await conceptByName('One-step equations');
    const clientId = randomUUID();
    const a = (await ok(answer(f.parent.token, f.child.id, one.questions[0].id, true, clientId))).body;
    const b = (await ok(answer(f.parent.token, f.child.id, one.questions[0].id, true, clientId))).body;
    expect(b).toEqual(a);
    expect(await ctx.prisma.learnResponse.count({ where: { childId: f.child.id } })).toBe(1);
    expect(a.mastery.evidence).toBe(1);
  });

  it('two identical requests at the same moment still count once', async () => {
    const f = await familyWithDevice(ctx);
    const one = await conceptByName('One-step equations');
    const clientId = randomUUID();
    const [x, y] = await Promise.all([
      answer(f.parent.token, f.child.id, one.questions[0].id, true, clientId),
      answer(f.parent.token, f.child.id, one.questions[0].id, true, clientId),
    ]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(await ctx.prisma.learnResponse.count({ where: { childId: f.child.id } })).toBe(1);
    expect(await ctx.prisma.learnMastery.findUniqueOrThrow({ where: { childId_conceptId: { childId: f.child.id, conceptId: one.id } } })).toMatchObject({ evidence: 1 });
  });

  it('mastery needs three answers; once the prerequisite is mastered the next recommendation moves on', async () => {
    const f = await familyWithDevice(ctx);
    const one = await conceptByName('One-step equations');
    const two = await conceptByName('Two-step equations');
    const r1 = (await ok(answer(f.parent.token, f.child.id, one.questions[0].id, true))).body;
    const r2 = (await ok(answer(f.parent.token, f.child.id, one.questions[1].id, true))).body;
    expect(r2.mastery.p).toBeGreaterThan(0.9); expect(r2.mastery.mastered).toBe(false); // high estimate, only 2 answers
    expect(r1.mastery.mastered).toBe(false);
    let n = (await ctx.http().get(learn(f.child.id, `subjects/${subjectId}/next`)).set(auth(f.parent.token)).expect(200)).body;
    expect(n.conceptId).toBe(one.id);
    const r3 = (await ok(answer(f.parent.token, f.child.id, one.questions[2].id, true))).body;
    expect(r3.mastery.mastered).toBe(true);
    n = (await ctx.http().get(learn(f.child.id, `subjects/${subjectId}/next`)).set(auth(f.parent.token)).expect(200)).body;
    expect(n.conceptId).toBe(two.id);
    expect(n.reason).toMatch(/One-step equations\) are mastered/);
    const m = (await ctx.http().get(learn(f.child.id, `subjects/${subjectId}/mastery`)).set(auth(f.parent.token)).expect(200)).body;
    expect(m.masteredCount).toBe(1); expect(m.total).toBe(6);
  });

  it('a question the child has not seen is offered before one they have', async () => {
    const f = await familyWithDevice(ctx);
    const one = await conceptByName('One-step equations');
    await ok(answer(f.parent.token, f.child.id, one.questions[0].id, true));
    const q = (await ctx.http().get(learn(f.child.id, `concepts/${one.id}/question`)).set(auth(f.parent.token)).expect(200)).body;
    expect(q.id).not.toBe(one.questions[0].id);
  });

  it('rejects an option that does not exist, an unknown question and malformed input', async () => {
    const f = await familyWithDevice(ctx);
    const one = await conceptByName('One-step equations');
    const url = learn(f.child.id, 'answers');
    await ctx.http().post(url).set(auth(f.parent.token)).send({ questionId: one.questions[0].id, chosenIndex: 5, clientId: randomUUID() }).expect(400);
    await ctx.http().post(url).set(auth(f.parent.token)).send({ questionId: randomUUID(), chosenIndex: 0, clientId: randomUUID() }).expect(404);
    await ctx.http().post(url).set(auth(f.parent.token)).send({ questionId: 'nope', chosenIndex: -1, clientId: 'x' }).expect(400);
  });
});

describe('who can see a child\'s learning', () => {
  it('another family cannot read or write it (404, same as any unknown child)', async () => {
    const f = await familyWithDevice(ctx);
    const other = await registerParent(ctx, 'Stranger');
    const one = await conceptByName('One-step equations');
    await ctx.http().get(learn(f.child.id, `subjects/${subjectId}/mastery`)).set(auth(other.token)).expect(404);
    await ctx.http().get(learn(f.child.id, `subjects/${subjectId}/next`)).set(auth(other.token)).expect(404);
    await ctx.http().get(learn(f.child.id, `concepts/${one.id}/question`)).set(auth(other.token)).expect(404);
    expect((await answer(other.token, f.child.id, one.questions[0].id, true)).status).toBe(404);
    expect(await ctx.prisma.learnResponse.count({ where: { childId: f.child.id } })).toBe(0);
  });
  it('a device token is not a guardian login', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().get(learn(f.child.id, `subjects/${subjectId}/mastery`)).set(f.deviceAuth).expect(401);
  });
  it('removing the child removes their learning data', async () => {
    const f = await familyWithDevice(ctx);
    const one = await conceptByName('One-step equations');
    await ok(answer(f.parent.token, f.child.id, one.questions[0].id, true));
    await ctx.prisma.childProfile.delete({ where: { id: f.child.id } });
    expect(await ctx.prisma.learnResponse.count({ where: { childId: f.child.id } })).toBe(0);
    expect(await ctx.prisma.learnMastery.count({ where: { childId: f.child.id } })).toBe(0);
  });
});
