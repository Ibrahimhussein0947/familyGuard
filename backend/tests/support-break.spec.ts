import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD } from './helpers';

describe('a child asks support for a break', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  async function staffToken(role: 'ADMIN' | 'SUPPORT' = 'SUPPORT') {
    const email = `s-${randomUUID().slice(0, 10)}@test.dev`;
    ctx.emails.push(email);
    await ctx.prisma.user.create({ data: { email, role, passwordHash: await hash(PASSWORD) } });
    return (await ctx.http().post('/v1/admin/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken as string;
  }
  const ask = (f: Awaited<ReturnType<typeof familyWithDevice>>, extra: object = {}) =>
    ctx.http().post('/v1/device/time-requests').set(f.deviceAuth).send({ requestedMinutes: 30, reason: 'I need my phone for homework', audience: 'SUPPORT', ...extra });
  const policy = async (f: Awaited<ReturnType<typeof familyWithDevice>>) => (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;

  it('staff approve it, the phone gets a break, the parent is told, and a parent cannot decide it', async () => {
    const f = await familyWithDevice(ctx);
    const created = (await ask(f).expect(201)).body;
    expect(created.audience).toBe('SUPPORT');
    await ask(f).expect(409); // one open request at a time

    // a parent does not see it in their list and cannot approve it themselves
    expect((await ctx.http().get(`/v1/children/${f.child.id}/time-requests`).set(auth(f.parent.token)).expect(200)).body).toEqual([]);
    await ctx.http().post(`/v1/time-requests/${created.id}/decision`).set(auth(f.parent.token)).send({ approve: true }).expect(409);
    // and a parent cannot use the admin panel
    await ctx.http().get('/v1/admin/break-requests').set(auth(f.parent.token)).expect(401);

    const t = await staffToken();
    const list = (await ctx.http().get('/v1/admin/break-requests').set(auth(t)).expect(200)).body;
    expect(list.find((r: { id: string }) => r.id === created.id)).toMatchObject({ child: 'Ali', requestedMinutes: 30, reason: 'I need my phone for homework' });

    const decide = (body: object) => ctx.http().post(`/v1/admin/break-requests/${created.id}/decision`).set(auth(t)).send(body);
    await decide({ approve: true, minutes: 30 }).expect(400); // a reason is always needed
    await decide({ approve: true, minutes: 500, reason: 'too long' }).expect(400); // two hours at most
    await decide({ approve: true, reason: 'no length given' }).expect(400);
    expect((await policy(f)).supportBreakUntil).toBeNull(); // nothing changed yet

    const before = Date.now();
    const done = (await decide({ approve: true, minutes: 45, reason: 'Checked with the parent by phone' }).expect(200)).body;
    expect(done).toMatchObject({ status: 'APPROVED', minutes: 45 });
    await decide({ approve: true, minutes: 45, reason: 'again' }).expect(409); // already decided

    const p = await policy(f);
    const until = Date.parse(p.supportBreakUntil);
    expect(until).toBeGreaterThan(before + 44 * 60_000);
    expect(until).toBeLessThan(Date.now() + 46 * 60_000);
    expect(p.latestTimeRequest).toMatchObject({ status: 'APPROVED', grantedMinutes: 45, audience: 'SUPPORT' });
    expect(p.signature).toBeTruthy();

    const notes = await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } });
    expect(notes.map((n) => n.title)).toEqual(expect.arrayContaining(['Ali asked support for a break', 'Support gave Ali a break']));
    expect(await ctx.prisma.auditLog.count({ where: { entityId: created.id, action: 'ADMIN_BREAK_GRANTED' } })).toBe(1);
  });

  it('a declined request gives no break and says so', async () => {
    const f = await familyWithDevice(ctx);
    const created = (await ask(f).expect(201)).body;
    const t = await staffToken('ADMIN');
    await ctx.http().post(`/v1/admin/break-requests/${created.id}/decision`).set(auth(t)).send({ approve: false, reason: 'Please ask your parent' }).expect(200);
    const p = await policy(f);
    expect(p.supportBreakUntil).toBeNull();
    expect(p.latestTimeRequest).toMatchObject({ status: 'DECLINED', audience: 'SUPPORT' });
    const notes = await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } });
    expect(notes.map((n) => n.title)).toContain("Support declined Ali's request");
  });

  it('a request for a parent still works as before and gives no break', async () => {
    const f = await familyWithDevice(ctx);
    const created = (await ctx.http().post('/v1/device/time-requests').set(f.deviceAuth).send({ requestedMinutes: 20 }).expect(201)).body;
    expect(created.audience).toBe('PARENT');
    await ctx.http().post(`/v1/time-requests/${created.id}/decision`).set(auth(f.parent.token)).send({ approve: true }).expect(200);
    expect((await policy(f)).supportBreakUntil).toBeNull();
    const t = await staffToken();
    await ctx.http().post(`/v1/admin/break-requests/${created.id}/decision`).set(auth(t)).send({ approve: true, minutes: 30, reason: 'not for staff' }).expect(404);
  });
});
