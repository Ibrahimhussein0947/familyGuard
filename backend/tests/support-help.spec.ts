import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

describe('support help: staff may change settings only while the parent allows it', () => {
  let ctx: Ctx;
  beforeAll(async () => { delete process.env.ADMIN_TWO_STEP; ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  async function staff(role: 'ADMIN' | 'SUPPORT' = 'ADMIN') {
    const email = `h-${randomUUID().slice(0, 10)}@test.dev`;
    ctx.emails.push(email);
    const user = await ctx.prisma.user.create({ data: { email, role, passwordHash: await hash(PASSWORD) } });
    const token = (await ctx.http().post('/v1/admin/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken as string;
    return { id: user.id, token };
  }

  it('is off by default, owner-only, and ends at once', async () => {
    const f = await familyWithDevice(ctx);
    const other = await registerParent(ctx);
    const a = await staff();
    const base = `/v1/admin/families/${f.parent.familyId}/help`;
    await ctx.http().get(base).set(auth(a.token)).expect(403);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-help`).set(auth(other.token)).send({ hours: 1 }).expect(404);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-help`).set(auth(f.parent.token)).send({ hours: 5 }).expect(400);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-help`).set(auth(f.parent.token)).send({ hours: 1 }).expect(200);
    expect((await ctx.http().get(base).set(auth(a.token)).expect(200)).body.children).toEqual([{ id: f.child.id, displayName: 'Ali' }]);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-help`).set(auth(f.parent.token)).send({ hours: 0 }).expect(200);
    await ctx.http().get(base).set(auth(a.token)).expect(403);
    // it also ends by itself
    await ctx.prisma.familyAccount.update({ where: { id: f.parent.familyId }, data: { supportHelpUntil: new Date(Date.now() - 1000) } });
    await ctx.http().get(base).set(auth(a.token)).expect(403);
  });

  it('staff changes are real, signed in the staff name, told to the parent, and limited to settings', async () => {
    const f = await familyWithDevice(ctx);
    const a = await staff('SUPPORT');
    const root = `/v1/admin/families/${f.parent.familyId}/help/children/${f.child.id}`;
    const body = { limits: [{ scope: 'DEVICE', weekdayMinutes: 45, weekendMinutes: 60 }], why: 'Parent could not save limits' };
    await ctx.http().put(`${root}/limits`).set(auth(a.token)).send(body).expect(403); // not allowed yet

    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-help`).set(auth(f.parent.token)).send({ hours: 24 }).expect(200);
    await ctx.http().put(`${root}/limits`).set(auth(a.token)).send({ limits: body.limits }).expect(400); // a reason is required
    await ctx.http().put(`${root}/limits`).set(auth(a.token)).send(body).expect(200);
    await ctx.http().post(`${root}/apps/block`).set(auth(a.token)).send({ packageName: 'com.example.game', why: 'Parent asked on the phone' }).expect(200);

    const policy = (await ctx.http().get(`/v1/children/${f.child.id}/policy`).set(auth(f.parent.token)).expect(200)).body;
    expect(policy.limits).toHaveLength(1);
    expect(policy.blockedApps.length).toBe(1);
    const mine = await ctx.http().get(`${root}/settings`).set(auth(a.token)).expect(200);
    expect(Object.keys(mine.body).sort()).toEqual(['blockedApps', 'limits', 'schedules', 'webProtection', 'websiteRules']);

    // the audit rows name staff, not the parent
    const rows = await ctx.prisma.auditLog.findMany({ where: { familyId: f.parent.familyId, action: { in: ['LIMITS_UPDATED', 'APP_BLOCKED'] } } });
    expect(rows.length).toBe(2);
    for (const r of rows) { expect(r.actorUserId).toBe(a.id); expect((r.metadata as { viaSupport?: boolean }).viaSupport).toBe(true); }

    // the parent sees what was done and why
    const log = (await ctx.http().get(`/v1/families/${f.parent.familyId}/support-help`).set(auth(f.parent.token)).expect(200)).body;
    expect(log.supportHelpUntil).not.toBeNull();
    expect(log.changes.map((c: { what: string; why: string }) => c.what).sort()).toEqual(['an app block', 'screen-time limits']);
    expect(log.changes[0].why).toBeTruthy();
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, title: 'Support changed a setting' } })).toBe(2);

    // nothing private or dangerous is reachable
    for (const path of ['location', 'camera', 'calls', 'find/ring', 'lost-mode', 'erase', 'removal-pin', 'trusted-contacts', 'remote-camera', 'call-controls']) {
      expect([404, 403]).toContain((await ctx.http().put(`${root}/${path}`).set(auth(a.token)).send({}).catch((e) => e)).status);
    }
    await ctx.http().get(`/v1/admin/families/${f.parent.familyId}/children/${f.child.id}/report`).query({ kind: 'weekly', date: '2026-01-05' }).set(auth(a.token)).expect(403);

    // a family that has not allowed it stays closed, and a parent's own token is not staff
    const other = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/admin/families/${other.parent.familyId}/help/children/${other.child.id}/limits`).set(auth(a.token)).send(body).expect(403);
    await ctx.http().put(`${root}/limits`).set(auth(f.parent.token)).send(body).expect(401);
    // turning it off stops staff straight away
    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-help`).set(auth(f.parent.token)).send({ hours: 0 }).expect(200);
    await ctx.http().put(`${root}/limits`).set(auth(a.token)).send(body).expect(403);
    // a child of another family cannot be reached through this one
    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-help`).set(auth(f.parent.token)).send({ hours: 1 }).expect(200);
    await ctx.http().put(`/v1/admin/families/${f.parent.familyId}/help/children/${other.child.id}/limits`).set(auth(a.token)).send(body).expect(404);
  });
});
