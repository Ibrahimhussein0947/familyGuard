import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, registerParent } from './helpers';
import { makeQuestions } from '../src/extras/quiz';

describe('family extras', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });
  type F = Awaited<ReturnType<typeof familyWithDevice>>;
  const policy = async (f: F) => (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;

  it('a parent sets phone-free time, says whether they kept it, and the child\'s phone sees it', async () => {
    const f = await familyWithDevice(ctx);
    const url = `/v1/families/${f.parent.familyId}/phone-free`;
    await ctx.http().post(`${url}/today`).set(auth(f.parent.token)).send({ kept: true }).expect(400); // nothing set yet
    await ctx.http().put(url).set(auth(f.parent.token)).send({ startMinute: 1140, endMinute: 1140 }).expect(400);
    await ctx.http().put(url).set(auth(f.parent.token)).send({ startMinute: 1140, endMinute: 1200 }).expect(200);
    const r = (await ctx.http().post(`${url}/today`).set(auth(f.parent.token)).send({ kept: true }).expect(200)).body;
    expect(r.keptToday).toBe(true);
    expect((await policy(f)).phoneFree).toMatchObject({ startMinute: 1140, endMinute: 1200, parents: [{ kept: 1, answered: 1 }] });
    const stranger = await registerParent(ctx);
    await ctx.http().get(url).set(auth(stranger.token)).expect(404);
  });

  it('five right answers earn 10 minutes, twice a day at most, and only when the parent turned it on', async () => {
    const f = await familyWithDevice(ctx);
    const start = () => ctx.http().post('/v1/device/quiz').set(f.deviceAuth);
    await start().expect(409);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ quizEnabled: true }).expect(200);

    const submit = async (right: boolean) => {
      const q = (await start().expect(201)).body;
      expect(q.questions).toHaveLength(5);
      expect(q.answers).toBeUndefined();
      const row = await ctx.prisma.quizAttempt.findUniqueOrThrow({ where: { id: q.id } });
      const answers = right ? row.answers : row.answers.map((a) => a + 1);
      const send = () => ctx.http().post(`/v1/device/quiz/${q.id}/answers`).set(f.deviceAuth).send({ answers });
      const first = (await send().expect(200)).body;
      if (!right) await send().expect(409); // one try per set
      return first;
    };
    expect((await submit(false)).passed).toBe(false);
    expect((await policy(f)).extraMinutesToday).toBe(0);
    expect((await submit(true)).passed).toBe(true);
    expect((await submit(true)).passed).toBe(true);
    expect((await policy(f)).extraMinutesToday).toBe(20);
    await start().expect(409);
  });

  it('keeps the danger number to a real phone number', async () => {
    const f = await familyWithDevice(ctx);
    const url = `/v1/children/${f.child.id}/extras`;
    await ctx.http().put(url).set(auth(f.parent.token)).send({ sosSmsPhone: 'call me' }).expect(400);
    await ctx.http().put(url).set(auth(f.parent.token)).send({ sosSmsPhone: '+251911234567' }).expect(200);
    expect((await policy(f)).sosSmsPhone).toBe('+251911234567');
    await ctx.http().put(url).set(auth(f.parent.token)).send({ sosSmsPhone: null }).expect(200);
    expect((await policy(f)).sosSmsPhone).toBeNull();
  });

  it('sends the daily mobile data limit to the phone, and null removes it', async () => {
    const f = await familyWithDevice(ctx);
    const url = `/v1/children/${f.child.id}/extras`;
    await ctx.http().put(url).set(auth(f.parent.token)).send({ dataLimitMb: 5 }).expect(400);
    await ctx.http().put(url).set(auth(f.parent.token)).send({ dataLimitMb: 100 }).expect(200);
    await ctx.http().put(url).set(auth(f.parent.token)).send({ quizEnabled: true }).expect(200); // other changes leave it alone
    expect((await policy(f)).dataLimitMb).toBe(100);
    await ctx.http().put(url).set(auth(f.parent.token)).send({ dataLimitMb: null }).expect(200);
    expect((await policy(f)).dataLimitMb).toBeNull();
  });

  it('asks easier questions of younger children', () => {
    expect(makeQuestions(7, () => 0.99).every((q) => q.text === '10 + 10' && q.answer === 20)).toBe(true);
    expect(makeQuestions(14, () => 0).every((q) => q.answer === 26)).toBe(true);
  });
});
