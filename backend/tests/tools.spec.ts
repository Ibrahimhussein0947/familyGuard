import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { PDF_READER } from '../src/learn/pdf-reader';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

describe('study tools', () => {
  let ctx: Ctx;
  const asked: { system: string; user: string }[] = [];
  const ai: TextWriter = {
    model: 'fake',
    write: async (system, user) => { asked.push({ system, user }); return 'Answer.'; },
    see: async (system, _image, type) => { asked.push({ system, user: type }); return 'Hint.'; },
  };
  beforeAll(async () => { ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai).overrideProvider(PDF_READER).useValue(async () => ['Frogs lay eggs.', '', 'Fish use gills.'])); });
  afterAll(async () => { await destroyCtx(ctx); });

  const family = async () => {
    const f = await familyWithDevice(ctx);
    const extras = (body: object) => ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send(body).expect(200);
    await extras({ learnEnabled: true });
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 6 }).expect(200);
    return { ...f, extras };
  };
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

  it('needs a parent\'s consent for photos and documents, and forgets documents when it is withdrawn', async () => {
    const f = await family();
    const photo = (mode: string, bytes = jpeg) => ctx.http().post('/v1/device/learn/homework').set(f.deviceAuth).field('subject', 'math').field('language', 'en').field('mode', mode).attach('file', bytes, 'q.jpg');
    await photo('HINT').expect(409);
    await f.extras({ uploadsEnabled: true });
    await photo('HINT', Buffer.from('not a picture')).expect(400);
    expect((await photo('HINT').expect(200)).body).toEqual({ answer: 'Hint.', asksLeft: 19 });
    expect(asked.at(-1)!.system).toContain('Do NOT give the solution');

    const add = () => ctx.http().post('/v1/device/learn/documents').set(f.deviceAuth).field('title', 'Biology').attach('file', Buffer.from('%PDF-1.4'), 'b.pdf');
    const doc = (await add().expect(201)).body.documents[0];
    expect(doc).toMatchObject({ title: 'Biology', pages: 3 });
    const ask = (body: object) => ctx.http().post(`/v1/device/learn/documents/${doc.id}/ask`).set(f.deviceAuth).send({ language: 'en', ...body });
    expect((await ask({ mode: 'ASK', question: 'What do fish use?' }).expect(200)).body.pages).toEqual([3]);
    expect((await ask({ mode: 'SUMMARY', from: 1, to: 1 }).expect(200)).body.pages).toEqual([1]);
    expect(asked.at(-1)!.user).not.toContain('gills');
    await ask({ mode: 'ASK' }).expect(400);
    const other = await family();
    await other.extras({ uploadsEnabled: true });
    await ctx.http().post(`/v1/device/learn/documents/${doc.id}/ask`).set(other.deviceAuth).send({ mode: 'SUMMARY', language: 'en' }).expect(404);
    await f.extras({ uploadsEnabled: false });
    expect(await ctx.prisma.learnDoc.count({ where: { childId: f.child.id } })).toBe(0);
  });

  it('teaches a skills step, practises a language and never invents sources', async () => {
    const f = await family();
    const coach = (body: object) => ctx.http().post('/v1/device/learn/coach').set(f.deviceAuth).send({ message: 'Start', language: 'en', ...body });
    await coach({ mode: 'SKILL' }).expect(400);
    await coach({ mode: 'SKILL', track: 'python', step: 0 }).expect(200);
    expect(asked.at(-1)!.system).toContain('Printing and variables');
    await coach({ mode: 'WRITING', target: 'om' }).expect(200);
    expect(asked.at(-1)!.system).toContain('practising Afaan Oromo');
    await coach({ mode: 'CONCEPT' }).expect(200);
    expect(asked.at(-1)!.system).toContain('NEVER name or invent');
    const done = (await ctx.http().post('/v1/device/learn/skills/python/steps/0').set(f.deviceAuth).expect(200)).body;
    expect(done.tracks.find((t: { id: string }) => t.id === 'python').done).toEqual([0]);
    await ctx.http().post('/v1/device/learn/skills/python/steps/9').set(f.deviceAuth).expect(404);
  });
});
