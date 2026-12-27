import { AI_CLIENT, TextWriter } from '../src/ai/claude.client';
import { TRANSCRIBER, Transcriber } from '../src/learn/transcriber';
import { clock, intoParts } from '../src/learn/video-parts';
import { auth, createCtx, Ctx, destroyCtx, PASSWORD, registerParent } from './helpers';

describe('cutting a video into parts', () => {
  it('cuts between sentences and shows the times', () => {
    const said = [{ start: 0, end: 40, text: 'a' }, { start: 41, end: 80, text: 'b' }, { start: 85, end: 120, text: 'c' }, { start: 121, end: 122, text: ' ' }];
    expect(intoParts(said)).toEqual([{ start: 0, end: 80, said: 'a b' }, { start: 85, end: 120, said: 'c' }]);
    expect([clock(5), clock(125), clock(3723)]).toEqual(['0:05', '2:05', '1:02:03']);
  });
});

describe('a video read part by part', () => {
  let ctx: Ctx;
  const two = process.env.ADMIN_TWO_STEP;
  const run = `Speech ${Date.now()}`;
  let heard = true;
  const fake: Transcriber = {
    transcribe: async () => (heard ? [{ start: 0, end: 60, text: `${run}: the sun is a star.` }, { start: 100, end: 130, text: 'Planets go round it.' }] : null),
    frames: async (_, seconds) => seconds.map(() => Buffer.from('jpg')),
  };
  const ai: TextWriter = {
    model: 'fake',
    write: async (_, user) => `A title\nThis part explains: ${user.includes('star') ? 'stars' : 'planets'}.`,
    see: async () => 'A drawing of the sun.',
  };
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'off'; ctx = await createCtx((b) => b.overrideProvider(TRANSCRIBER).useValue(fake).overrideProvider(AI_CLIENT).useValue(ai)); });
  afterAll(async () => { await ctx.prisma.eduResource.deleteMany({ where: { title: run } }); process.env.ADMIN_TWO_STEP = two; await destroyCtx(ctx); });

  it('explains each part for a person to check, keeping their description, and a failure changes nothing', async () => {
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    const admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
    // an MP4 begins this way
    const sound = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftypisom${run}`)]);
    const upload = ctx.http().post('/v1/admin/dataset/media').set(admin);
    for (const [k, v] of Object.entries({ title: run, country: 'Ethiopia', curriculum: 'Test', grade: '6', subject: 'science', category: 'VIDEO', rights: 'OWNED', language: 'en', notes: 'About the sun.' })) upload.field(k, v);
    const { id } = (await upload.attach('file', sound, 'sun.mp4').expect(201)).body;

    const finished = async () => {
      for (let i = 0; i < 100; i++) {
        const r = await ctx.prisma.eduResource.findUniqueOrThrow({ where: { id } });
        if (r.status !== 'PROCESSING') return r;
        await new Promise((done) => setTimeout(done, 50));
      }
      throw new Error('still processing');
    };
    const start = () => ctx.http().post(`/v1/admin/dataset/resources/${id}/process`).set(admin).send({}).expect(200);

    expect((await start()).body.status).toBe('PROCESSING');
    let r = await finished();
    expect(r).toMatchObject({ status: 'NEEDS_REVIEW', notes: [
      'About the sun.',
      `Part 1 (0:00 to 1:00): A title\nThis part explains: stars.\nOn screen: A drawing of the sun.\nSaid: ${run}: the sun is a star.`,
      'Part 2 (1:40 to 2:10): A title\nThis part explains: planets.\nOn screen: A drawing of the sun.\nSaid: Planets go round it.',
    ].join('\n\n') });
    const first = r.notes;
    await start();
    expect((await finished()).notes).toBe(first);
    expect(r.pages).toEqual([r.notes]);

    heard = false;
    await start();
    r = await finished();
    expect(r.notes).toContain('the sun is a star');
    expect(r.issues.join()).toContain('could not be read');
  });
});
