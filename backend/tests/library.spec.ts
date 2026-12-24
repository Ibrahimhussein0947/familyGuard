import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { PASSAGE_CHARS, splitDocument } from '../src/learn/passages';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

describe('approved lesson library', () => {
  let ctx: Ctx;
  let system = '';
  const ai: TextWriter = { model: 'fake', write: async (s) => { system = s; return 'An answer.'; } };
  const two = process.env.ADMIN_TWO_STEP;
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai)); });
  afterAll(async () => { process.env.ADMIN_TWO_STEP = two; await destroyCtx(ctx); });

  const staff = async () => {
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    return auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
  };

  it('cuts a document into passages and keeps the page numbers', () => {
    const parts = splitDocument(`[page 4]\nFirst paragraph.\n\nSecond one.\n[page 5]\n${'word '.repeat(700)}`);
    expect(parts[0]).toEqual({ page: '4', text: 'First paragraph.\n\nSecond one.' });
    expect(parts.length).toBeGreaterThan(2);
    expect(parts.slice(1).every((p) => p.page === '5' && p.text.length <= PASSAGE_CHARS)).toBe(true);
  });

  it('gives the tutor only approved text, with its source and page', async () => {
    const admin = await staff();
    const f = await familyWithDevice(ctx);
    const word = `zyx${Date.now()}`; // a word no other test's passage has
    const material = { country: 'Ethiopia', curriculum: 'Test curriculum', grade: 8, subject: 'science', topic: 'Atoms', source: 'Test handout', text: `[page 12]\nThe ${word} particle is a made-up example used by this test.` };
    await ctx.http().post('/v1/admin/learning').set(auth(f.parent.token)).send(material).expect(401); // a parent is not staff
    expect((await ctx.http().post('/v1/admin/learning').set(admin).send(material).expect(201)).body).toEqual({ added: 1, duplicates: 0 });
    expect((await ctx.http().post('/v1/admin/learning').set(admin).send(material).expect(201)).body).toEqual({ added: 0, duplicates: 1 });

    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 8 }).expect(200);
    const ask = async () => (await ctx.http().post('/v1/device/learn/ask').set(f.deviceAuth).send({ subject: 'science', question: `What is the ${word} particle?`, language: 'en' }).expect(200)).body;

    expect((await ask()).sources).toEqual([]); // still waiting for review
    expect(system).not.toContain(word);
    const row = await ctx.prisma.learningPassage.findFirstOrThrow({ where: { text: { contains: word } } });
    await ctx.http().post(`/v1/admin/learning/${row.id}/review`).set(admin).send({ status: 'APPROVED' }).expect(200);
    expect((await ask()).sources).toEqual(['Test handout, page 12']);
    expect(system).toContain(word);
    await ctx.http().put(`/v1/admin/learning/${row.id}`).set(admin).send({ text: `The ${word} particle, corrected by a reviewer.` }).expect(200);
    expect((await ask()).sources).toEqual([]); // an edit waits for review again
    await ctx.prisma.learningPassage.delete({ where: { id: row.id } });
  });
});
