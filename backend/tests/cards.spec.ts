import { reviewed, sides } from '../src/learn/cards';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

const DAY = 86_400_000;

describe('flashcards', () => {
  it('waits longer each time a card is known and starts again when it is not', () => {
    const gap = (box: number | null, knew: boolean) => reviewed(box, knew, 0).due.getTime() / DAY;
    expect([null, 1, 2, 3, 4, 5].map((box) => gap(box, true))).toEqual([1, 3, 7, 14, 30, 30]);
    expect(reviewed(4, false, 0)).toMatchObject({ box: 0 });
    expect(gap(4, false)).toBe(1);
  });

  it('makes a card only of a question that stands without its choices', () => {
    const q = { type: 'MULTIPLE_CHOICE', text: 'What is 2 + 2?', options: ['3', '4'], answerIndex: 1, answerText: null };
    expect(sides(q)).toEqual({ front: 'What is 2 + 2?', back: '4' });
    expect(sides({ ...q, text: 'Which of these is a noun?' })).toBeNull();
    expect(sides({ ...q, type: 'ESSAY' })).toBeNull();
    expect(sides({ ...q, type: 'SHORT_ANSWER', answerText: 'Four' })).toEqual({ front: 'What is 2 + 2?', back: 'Four' });
  });
});

describe('a child\'s flashcards', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('serves approved questions, and keeps a known card back until it is due', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 11 } });
    const base = { grade: 11, subject: 'science', topic: 'Cells', difficulty: 'EASY', type: 'SHORT_ANSWER', options: [], answerText: 'Nucleus', explanation: 'It holds the genes.', createdBy: f.child.id };
    const ready = await ctx.prisma.learningQuestion.create({ data: { ...base, text: 'What holds the genes?', status: 'APPROVED' } });
    const draft = await ctx.prisma.learningQuestion.create({ data: { ...base, text: 'Not checked yet' } });
    try {
      const get = async () => (await ctx.http().get('/v1/device/learn/cards?subject=science&language=en').set(f.deviceAuth).expect(200)).body;
      const review = (id: string, body: object) => ctx.http().post(`/v1/device/learn/cards/${id}`).set(f.deviceAuth).send(body);
      expect((await get()).cards).toEqual([{ id: ready.id, topic: 'Cells', front: 'What holds the genes?', back: 'Nucleus', why: 'It holds the genes.' }]);
      await review(draft.id, { knew: true }).expect(404);
      await review(ready.id, {}).expect(400);
      const first = (await review(ready.id, { knew: true }).expect(200)).body.due;
      expect((await review(ready.id, { knew: true }).expect(200)).body.due).toBe(first);
      expect(await get()).toEqual({ cards: [], total: 1, next: first });
      await ctx.prisma.learnCard.updateMany({ where: { childId: f.child.id }, data: { due: new Date(Date.now() - 2 * DAY) } });
      expect((await get()).cards).toHaveLength(1);
    } finally {
      await ctx.prisma.learningQuestion.deleteMany({ where: { id: { in: [ready.id, draft.id] } } });
    }
  });
});
