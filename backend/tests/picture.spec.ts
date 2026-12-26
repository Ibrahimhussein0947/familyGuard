import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { checkSlides, parseLesson } from '../src/learn/picture';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

const slide = { say: 'One half.', shapes: [{ t: 'slice', x: 50, y: 50, r: 30, from: 0, to: 180, fill: 'blue' }, { t: 'text', x: 50, y: 90, text: '1/2' }] };

describe('picture lesson rules', () => {
  it('keeps only known shapes and fields, inside the sheet', () => {
    expect(checkSlides([{ say: 'a', shapes: [{ t: 'circle', x: 1, y: 2, r: 3, onclick: 'x' }] }])).toEqual([{ say: 'a', shapes: [{ t: 'circle', x: 1, y: 2, r: 3 }] }]);
    expect(checkSlides([{ say: 'a', shapes: [{ t: 'script', x: 1 }] }])).toBeNull();
    expect(checkSlides([{ say: 'a', shapes: [{ t: 'circle', x: 101, y: 2, r: 3 }] }])).toBeNull();
    expect(checkSlides([{ say: 'a', shapes: [{ t: 'rect', x: 1, y: 2, w: 3, h: 4, fill: 'url(x)' }] }])).toBeNull();
    expect(checkSlides([])).toBeNull();
    expect(parseLesson(`Here: ${JSON.stringify({ title: 'Halves', slides: [slide] })}`)?.title).toBe('Halves');
    expect(parseLesson('not json')).toBeNull();
  });
});

describe('picture lessons', () => {
  let ctx: Ctx;
  const two = process.env.ADMIN_TWO_STEP;
  let reply: string | null = null;
  const ai: TextWriter = { model: 'fake', write: async () => reply };
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx((b) => b.overrideProvider(AI_CLIENT).useValue(ai)); });
  afterAll(async () => { process.env.ADMIN_TWO_STEP = two; await destroyCtx(ctx); });

  it('reaches a pupil only after a review, and goes with its passage', async () => {
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    const admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
    const post = (path: string, body: object, code = 201) => ctx.http().post(`/v1/admin/learning/${path}`).set(admin).send(body).expect(code);
    const topic = `Pic ${Date.now()}`;
    const passage = await ctx.prisma.learningPassage.create({
      data: { country: 'Ethiopia', curriculum: 'National', grade: 7, subject: 'math', topic, source: 'Book', text: 'A half is one of two equal parts.', textHash: String(Date.now()).padEnd(64, '0'), status: 'APPROVED', createdBy: '00000000-0000-0000-0000-000000000000' },
    });

    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.http().put('/v1/device/learn/grade').set(f.deviceAuth).send({ grade: 7 }).expect(200);
    const pictures = async () => (await ctx.http().get(`/v1/device/learn/path/lesson?subject=math&topic=${encodeURIComponent(topic)}`).set(f.deviceAuth).expect(200)).body.pictures;

    reply = 'sorry';
    await post('pictures/generate', { passageId: passage.id }, 503);
    reply = JSON.stringify({ title: 'Halves', slides: [slide] });
    const id = (await post('pictures/generate', { passageId: passage.id })).body.id;
    expect(await pictures()).toEqual([]);
    await post(`pictures/${id}/review`, { status: 'APPROVED' }, 200);
    expect(await pictures()).toEqual([expect.objectContaining({ title: 'Halves', origin: 'AI' })]);

    // an edit waits for review again, and a wrong one is refused
    await ctx.http().put(`/v1/admin/learning/pictures/${id}`).set(admin).send({ title: 'Halves', slides: [{ say: 'x', shapes: [] }] }).expect(400);
    await ctx.http().put(`/v1/admin/learning/pictures/${id}`).set(admin).send({ title: 'Two halves', slides: [slide] }).expect(200);
    expect(await pictures()).toEqual([]);

    await post(`pictures/${id}/review`, { status: 'APPROVED' }, 200);
    await ctx.prisma.learningPassage.delete({ where: { id: passage.id } });
    expect(await pictures()).toEqual([]);
  });
});
