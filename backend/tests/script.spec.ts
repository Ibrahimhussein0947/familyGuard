import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { chaptersOf, parseScript } from '../src/learn/script';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

const scene = (say: string, pages: number[] = [2]) => ({ say, shapes: [{ t: 'circle', x: 50, y: 50, r: 20 }], pages });

describe('chapters and lesson scripts', () => {
  it('finds chapter headings, ignores a table of contents and falls back to parts', () => {
    expect(chaptersOf(['Contents\nChapter 1\nChapter 2', 'Chapter 1 Water\ntext', 'more', 'UNIT II Air'])).toEqual([
      { title: 'Before the first chapter', from: 1, to: 1 }, { title: 'Chapter 1 Water', from: 2, to: 3 }, { title: 'UNIT II Air', from: 4, to: 4 },
    ]);
    expect(chaptersOf(Array.from({ length: 12 }, () => 'x')).map((c) => [c.from, c.to])).toEqual([[1, 10], [11, 12]]);
  });

  it('keeps good scenes and marks those that name no page of the chapter', () => {
    const raw = JSON.stringify({ title: 'Water', scenes: [scene('a'), scene('b', [9]), { ...scene('c'), extra: true }, { say: 'bad', shapes: [] }] });
    expect(parseScript(raw, 2, 3)!.scenes.map((s) => [s.say, s.pages, s.extra])).toEqual([['a', [2], false], ['b', [], true], ['c', [2], true]]);
    expect(parseScript('no', 1, 2)).toBeNull();
    expect(parseScript(JSON.stringify({ title: 'x', scenes: [scene('a')] }), 1, 2)).toBeNull();
  });
});

describe('a lesson made from a chapter of a pupil\'s document', () => {
  let ctx: Ctx;
  let reply: string | null = null;
  const ai: TextWriter = { model: 'fake', write: async () => reply };
  beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai)); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('needs consent, is made in the background and goes with the document', async () => {
    const f = await familyWithDevice(ctx);
    const extras = (body: object) => ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send(body).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 7 }).expect(200);
    const doc = await ctx.prisma.learnDoc.create({ data: { childId: f.child.id, title: 'Notes', pages: ['Chapter 1 Rain\nWater evaporates.', 'Clouds make rain.'] } });
    const base = `/v1/device/learn/documents/${doc.id}`;
    const start = (code: number) => ctx.http().post(`${base}/lessons`).set(f.deviceAuth).send({ from: 1, to: 2, level: 'BASIC' }).expect(code);
    const read = async (id: string) => (await ctx.http().get(`/v1/device/learn/scripts/${id}`).set(f.deviceAuth).expect(200)).body;
    const done = async (id: string) => {
      for (let i = 0; i < 50; i++) { const l = await read(id); if (l.status !== 'MAKING') return l; await new Promise((r) => setTimeout(r, 100)); }
      throw new Error('never finished');
    };
    const asked = () => ctx.prisma.learnSet.count({ where: { childId: f.child.id, kind: 'ASK' } });
    await start(409);
    await extras({ uploadsEnabled: true });

    reply = 'no';
    expect((await done((await start(202)).body.id)).status).toBe('FAILED');
    expect(await asked()).toBe(0); // a failed lesson does not use up the day

    reply = JSON.stringify({ title: 'How rain forms', scenes: [scene('a', [1]), scene('b'), scene('c')] });
    const lesson = await done((await start(202)).body.id);
    expect(lesson).toMatchObject({ status: 'READY', title: 'How rain forms', origin: 'NOTES', cut: false });
    expect(lesson.slides).toHaveLength(3);
    expect(await asked()).toBe(1);

    const list = (await ctx.http().get(`${base}/chapters`).set(f.deviceAuth).expect(200)).body;
    expect(list.chapters).toEqual([{ title: 'Chapter 1 Rain', from: 1, to: 2 }]);
    expect(list.lessons).toHaveLength(2);
    await ctx.http().delete(base).set(f.deviceAuth).expect(200);
    expect(await ctx.prisma.learnLesson.count({ where: { docId: doc.id } })).toBe(0);
  });
});
