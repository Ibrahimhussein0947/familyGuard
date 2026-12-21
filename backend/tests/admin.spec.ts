import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { totpMasterKey } from '../src/admin/admin.service';
import { base32Encode, currentStep, matchTotp, newTotpSecret, openSecret, sealSecret, totpCode } from '../src/admin/totp';
import { StaffAlertService } from '../src/complaints/staff-alert.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { RetentionService } from '../src/retention/retention.service';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent, waitFor } from './helpers';

describe('one-time codes', () => {
  it('matches the RFC 6238 test vectors', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totpCode(secret, Math.floor(59 / 30))).toBe('287082');
    expect(totpCode(secret, Math.floor(1111111109 / 30))).toBe('081804');
    expect(matchTotp(secret, '287082', 59_000)).toBe(1);
    expect(matchTotp(secret, '287082', 200_000)).toBeNull();
  });

  it('the stored secret can only be opened with the server key', () => {
    const secret = newTotpSecret();
    const sealed = sealSecret(secret, 'a'.repeat(32));
    expect(sealed).not.toContain(secret);
    expect(openSecret(sealed, 'a'.repeat(32))).toBe(secret);
    expect(openSecret(sealed, 'b'.repeat(32))).toBeNull();
  });
});

describe('admin panel API', () => {
  let ctx: Ctx;
  beforeAll(async () => { process.env.ADMIN_TWO_STEP = 'on'; ctx = await createCtx(); });
  afterAll(async () => { delete process.env.ADMIN_TWO_STEP; await destroyCtx(ctx); });

  async function staff(role: 'ADMIN' | 'SUPPORT') {
    const email = `s-${randomUUID().slice(0, 10)}@test.dev`;
    ctx.emails.push(email);
    const secret = newTotpSecret();
    const user = await ctx.prisma.user.create({
      data: { email, role, passwordHash: await hash(PASSWORD), totpSecret: sealSecret(secret, totpMasterKey()) },
    });
    const code = () => totpCode(secret, currentStep());
    const login = (body: object = {}) => ctx.http().post('/v1/admin/login').send({ email, password: PASSWORD, code: code(), ...body });
    return { id: user.id, email, code, login };
  }
  const token = async (role: 'ADMIN' | 'SUPPORT') => {
    const s = await staff(role);
    return { ...s, token: (await s.login().expect(200)).body.accessToken as string };
  };

  it('needs the right password and code, and a code works only once', async () => {
    const s = await staff('ADMIN');
    await s.login({ password: 'wrong-password-here' }).expect(401);
    await s.login({ code: s.code() === '000000' ? '111111' : '000000' }).expect(401);
    const code = s.code();
    await s.login({ code }).expect(200);
    await s.login({ code }).expect(401);
  });

  it('with the code switched off, email and password are enough for staff but never for a parent', async () => {
    delete process.env.ADMIN_TWO_STEP;
    try {
      expect((await ctx.http().get('/v1/admin/login-options').expect(200)).body).toEqual({ codeRequired: false });
      const s = await staff('ADMIN');
      await ctx.http().post('/v1/admin/login').send({ email: s.email, password: PASSWORD }).expect(200);
      await ctx.http().post('/v1/admin/login').send({ email: s.email, password: 'wrong-password-here' }).expect(401);
      const p = await registerParent(ctx);
      await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(401);
    } finally {
      process.env.ADMIN_TWO_STEP = 'on';
    }
  });

  it('a parent cannot sign in to the panel', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD, code: '123456' }).expect(401);
  });

  it('a staff session is not a parent session, and stops working when the role is removed', async () => {
    const a = await token('ADMIN');
    await ctx.http().get('/v1/me').set(auth(a.token)).expect(401);
    await ctx.http().get('/v1/admin/stats').set(auth(a.token)).expect(200);
    await ctx.prisma.user.update({ where: { id: a.id }, data: { role: 'PARENT' } });
    await ctx.http().get('/v1/admin/stats').set(auth(a.token)).expect(401);
  });

  it('lists accounts and families without secrets or child details', async () => {
    const f = await familyWithDevice(ctx);
    const a = await token('SUPPORT');
    const users = await ctx.http().get('/v1/admin/users').query({ search: f.parent.email }).set(auth(a.token)).expect(200);
    expect(users.body.items).toHaveLength(1);
    expect(JSON.stringify(users.body)).not.toMatch(/passwordHash|totp|argon2/i);
    const families = await ctx.http().get('/v1/admin/families').query({ search: f.parent.email }).set(auth(a.token)).expect(200);
    expect(families.body.items[0]).toMatchObject({ ownerEmail: f.parent.email, children: 1, devices: 1 });
    expect(JSON.stringify(families.body)).not.toMatch(/Ali/);
  });

  it('the audit log shows account events only', async () => {
    const p = await registerParent(ctx);
    await ctx.prisma.auditLog.create({ data: { actorUserId: p.userId, action: 'LOCATION_VIEWED', entity: 'child_profiles', entityId: 'child-secret' } });
    const a = await token('ADMIN');
    const log = await ctx.http().get('/v1/admin/audit').set(auth(a.token)).expect(200);
    expect(log.body.items.length).toBeGreaterThan(0);
    expect(JSON.stringify(log.body)).not.toMatch(/LOCATION_VIEWED|child-secret/);
  });

  it('SUPPORT can sign a person out but cannot suspend', async () => {
    const p = await registerParent(ctx);
    const s = await token('SUPPORT');
    await ctx.http().post(`/v1/admin/users/${p.userId}/suspend`).set(auth(s.token)).send({ reason: 'testing' }).expect(403);
    await ctx.http().post(`/v1/admin/users/${p.userId}/sign-out`).set(auth(s.token)).send({ reason: 'lost phone' }).expect(200);
    await ctx.http().post('/v1/auth/refresh').send({ refreshToken: p.refreshToken }).expect(401);
  });

  it('suspend and restore, with a reason recorded', async () => {
    const p = await registerParent(ctx);
    const a = await token('ADMIN');
    const url = `/v1/admin/users/${p.userId}`;
    await ctx.http().post(`${url}/suspend`).set(auth(a.token)).send({}).expect(400);
    await ctx.http().post(`${url}/suspend`).set(auth(a.token)).send({ reason: 'abuse report' }).expect(200);
    await ctx.http().get('/v1/me').set(auth(p.token)).expect(401);
    await ctx.http().post(`${url}/restore`).set(auth(a.token)).send({ reason: 'cleared' }).expect(200);
    await ctx.http().get('/v1/me').set(auth(p.token)).expect(200);
    const rows = await ctx.prisma.auditLog.findMany({ where: { actorUserId: a.id, action: { startsWith: 'ADMIN_USER_' } } });
    expect(rows).toHaveLength(2);
  });

  it('staff accounts cannot be changed from the panel', async () => {
    const a = await token('ADMIN');
    const other = await staff('ADMIN');
    for (const id of [a.id, other.id]) {
      await ctx.http().post(`/v1/admin/users/${id}/suspend`).set(auth(a.token)).send({ reason: 'testing' }).expect(403);
    }
  });

  it('suspension does not cancel a requested deletion', async () => {
    const p = await registerParent(ctx);
    const a = await token('ADMIN');
    await ctx.http().post('/v1/me/delete').set(auth(p.token)).send({ password: PASSWORD }).expect(200);
    await ctx.http().post(`/v1/admin/users/${p.userId}/suspend`).set(auth(a.token)).send({ reason: 'testing' }).expect(200);
    await ctx.app.get(RetentionService).run(new Date(Date.now() + 15 * 24 * 3600_000));
    expect(await ctx.prisma.user.findUnique({ where: { id: p.userId } })).toBeNull();
  });

  it('ADMIN changes a plan; SUPPORT cannot', async () => {
    const p = await registerParent(ctx);
    await ctx.prisma.subscriptionPlan.upsert({ where: { code: 'TESTBIG' }, create: { code: 'TESTBIG', name: 'Test big', priceCents: 1, maxChildren: 9, features: { basicSafety: ['block_app'] } }, update: {} });
    const url = `/v1/admin/families/${p.familyId}/plan`;
    const s = await token('SUPPORT');
    await ctx.http().post(url).set(auth(s.token)).send({ planCode: 'TESTBIG', reason: 'testing' }).expect(403);
    const a = await token('ADMIN');
    await ctx.http().post(url).set(auth(a.token)).send({ planCode: 'NOPE', reason: 'testing' }).expect(400);
    await ctx.http().post(url).set(auth(a.token)).send({ planCode: 'TESTBIG', reason: 'testing' }).expect(200);
    const live = await ctx.prisma.subscription.findMany({ where: { familyId: p.familyId, status: 'ACTIVE' }, include: { plan: true } });
    expect(live.map((l) => l.plan.code)).toEqual(['TESTBIG']);
    await ctx.prisma.subscription.deleteMany({ where: { plan: { code: 'TESTBIG' } } });
    await ctx.prisma.subscriptionPlan.delete({ where: { code: 'TESTBIG' } });
  });

  it('reports open only while the family owner allows it, and each view is logged', async () => {
    const f = await familyWithDevice(ctx);
    const other = await familyWithDevice(ctx);
    const a = await token('ADMIN');
    const base = `/v1/admin/families/${f.parent.familyId}/children`;
    const report = (child: string) => ctx.http().get(`${base}/${child}/report`).query({ kind: 'weekly', date: '2026-01-05' }).set(auth(a.token));
    const allow = (enabled: boolean) => ctx.http().put(`/v1/families/${f.parent.familyId}/support-access`).set(auth(f.parent.token)).send({ enabled }).expect(200);

    await ctx.http().get(base).set(auth(a.token)).expect(403);
    await report(f.child.id).expect(403);
    await ctx.http().put(`/v1/families/${f.parent.familyId}/support-access`).set(auth(other.parent.token)).send({ enabled: true }).expect(404);

    await allow(true);
    expect((await ctx.http().get(base).set(auth(a.token)).expect(200)).body).toEqual([{ id: f.child.id, displayName: 'Ali' }]);
    expect((await report(f.child.id).expect(200)).body.childName).toBe('Ali');
    await report(other.child.id).expect(404);
    await report(f.child.id).expect(200);
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, type: 'SYSTEM', title: { not: 'Controls allowed' } } })).toBe(1); // told once, not on every view
    expect(await ctx.prisma.auditLog.count({ where: { actorUserId: a.id, action: 'ADMIN_REPORT_VIEWED' } })).toBe(2);

    await ctx.prisma.familyAccount.update({ where: { id: f.parent.familyId }, data: { supportAccessUntil: new Date(Date.now() - 1000) } });
    await report(f.child.id).expect(403);
    await allow(true);
    await allow(false);
    await report(f.child.id).expect(403);
  });

  it('signing out ends the session, and a newer sign-in replaces the older one', async () => {
    const a = await token('ADMIN');
    await ctx.http().post('/v1/admin/logout').set(auth(a.token)).expect(200);
    await ctx.http().get('/v1/admin/stats').set(auth(a.token)).expect(401);
    await ctx.prisma.user.update({ where: { id: a.id }, data: { totpLastStep: null } });
    const first = (await a.login().expect(200)).body.accessToken;
    await ctx.prisma.user.update({ where: { id: a.id }, data: { totpLastStep: null } });
    const second = (await a.login().expect(200)).body.accessToken;
    await ctx.http().get('/v1/admin/stats').set(auth(first)).expect(401);
    await ctx.http().get('/v1/admin/stats').set(auth(second)).expect(200);
  });

  it('locks an email after five wrong sign-ins, even with the right details', async () => {
    const s = await staff('ADMIN');
    for (let i = 0; i < 5; i++) await s.login({ password: 'wrong-password-here' }).expect(401);
    await s.login().expect(429);
  });

  it('ADMIN blocks and unblocks a website; SUPPORT only reads', async () => {
    const domain = `${randomUUID().slice(0, 8)}.com`;
    const change = (t: string, category: string) => ctx.http().post('/v1/admin/domains').set(auth(t)).send({ domain, category, reason: 'testing' });
    const s = await token('SUPPORT');
    await change(s.token, 'ADULT').expect(403);
    const a = await token('ADMIN');
    await change(a.token, 'ADULT').expect(200);
    const list = () => ctx.http().get('/v1/admin/domains').query({ search: domain }).set(auth(s.token)).expect(200);
    expect((await list()).body.items).toMatchObject([{ domain, category: 'ADULT' }]);
    await change(a.token, 'NONE').expect(200);
    expect((await list()).body.items).toEqual([]);
    await ctx.prisma.webDomainCategory.delete({ where: { domain } });
  });

  it('a suspended parent still gets a child SOS on the phone, and no other alert', async () => {
    const f = await familyWithDevice(ctx);
    const phone = `phone-${randomUUID()}`;
    await ctx.prisma.parentPushToken.create({ data: { userId: f.parent.userId, token: phone } });
    const a = await token('ADMIN');
    await ctx.http().post(`/v1/admin/users/${f.parent.userId}/suspend`).set(auth(a.token)).send({ reason: 'testing' }).expect(200);
    const notifications = ctx.app.get(NotificationsService);
    ctx.push.notified.length = 0;
    await notifications.notifyGuardians(f.parent.familyId, 'SAFETY_ALERT', 'Protection off', 'x', { kind: 'PROTECTION_LOST' });
    await notifications.notifyGuardians(f.parent.familyId, 'SAFETY_ALERT', 'SOS', 'x', { kind: 'SOS' });
    expect(await waitFor(() => ctx.push.notified.some((n) => n.data.kind === 'SOS'))).toBe(true);
    await new Promise((r) => setTimeout(r, 200));
    expect(ctx.push.notified.filter((n) => n.token === phone).map((n) => n.data.kind)).toEqual(['SOS']);
  });

  it('complaints: parents and children send them, staff answer, and a child\'s stays private from parents', async () => {
    const f = await familyWithDevice(ctx);
    const s = await token('SUPPORT');
    await ctx.http().post('/v1/complaints').set(auth(f.parent.token)).send({ category: 'ACCOUNT', message: 'I cannot change my plan' }).expect(201);
    await ctx.http().post('/v1/device/complaints').set(f.deviceAuth).send({ category: 'SAFETY', message: 'secret from the child' }).expect(201);
    const mine = await ctx.http().get('/v1/complaints').set(auth(f.parent.token)).expect(200);
    expect(mine.body).toHaveLength(1);
    expect(JSON.stringify(mine.body)).not.toContain('secret from the child');
    await ctx.http().get('/v1/admin/complaints').set(auth(f.parent.token)).expect(401);

    const all = await ctx.http().get('/v1/admin/complaints').query({ status: 'OPEN' }).set(auth(s.token)).expect(200);
    const fromChild = all.body.items.find((c: { message: string }) => c.message === 'secret from the child');
    expect(fromChild).toMatchObject({ from: 'Ali (child)', category: 'SAFETY' });
    await ctx.http().post(`/v1/admin/complaints/${fromChild.id}/answer`).set(auth(s.token)).send({ reply: 'We are here to help', resolve: true }).expect(200);
    const childList = await ctx.http().get('/v1/device/complaints').set(f.deviceAuth).expect(200);
    expect(childList.body[0]).toMatchObject({ reply: 'We are here to help', status: 'RESOLVED' });
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, type: 'SYSTEM', title: { not: 'Controls allowed' } } })).toBe(0); // not told about the child's

    const log = await ctx.http().get('/v1/admin/audit').set(auth(s.token)).expect(200);
    expect(JSON.stringify(log.body)).not.toMatch(/secret from the child|We are here to help/);
  });

  it('a sender can have only five complaints waiting', async () => {
    const p = await registerParent(ctx);
    const send = () => ctx.http().post('/v1/complaints').set(auth(p.token)).send({ category: 'OTHER', message: 'hello there' });
    for (let i = 0; i < 5; i++) await send().expect(201);
    await send().expect(429);
  });

  it('ADMIN records payments once, sees totals, and can cancel a mistake; a paid period ends', async () => {
    const f = await familyWithDevice(ctx);
    const a = await token('ADMIN');
    const code = `P${randomUUID().slice(0, 8).toUpperCase()}`;
    const plan = { code, name: 'Test paid', price: 120.5, currency: 'ETB', maxChildren: 4, active: true, reason: 'testing' };
    const support = await token('SUPPORT');
    await ctx.http().post('/v1/admin/plans').set(auth(support.token)).send(plan).expect(403);
    await ctx.http().get('/v1/admin/payments').set(auth(support.token)).expect(403);
    await ctx.http().post('/v1/admin/plans').set(auth(a.token)).send({ ...plan, code: 'FREE' }).expect(400);
    await ctx.http().post('/v1/admin/plans').set(auth(a.token)).send(plan).expect(200);

    const pay = (reference: string) => ctx.http().post(`/v1/admin/families/${f.parent.familyId}/payments`).set(auth(a.token))
      .send({ planCode: code, amount: 241, months: 2, method: 'BANK', reference });
    const ref = randomUUID();
    const first = new Date((await pay(ref).expect(200)).body.paidUntil);
    await pay(ref).expect(409);
    const second = new Date((await pay(`${ref}-2`).expect(200)).body.paidUntil);
    expect(second.getTime() - first.getTime()).toBeGreaterThan(50 * 24 * 3600_000); // added to the time already paid

    const list = (await ctx.http().get('/v1/admin/payments').set(auth(a.token)).expect(200)).body;
    const mine = list.items.find((p: { reference: string }) => p.reference === ref);
    expect(mine).toMatchObject({ amountCents: 24100, currency: 'ETB', ownerEmail: f.parent.email });
    await ctx.http().post(`/v1/admin/payments/${mine.id}/void`).set(auth(a.token)).send({ reason: 'typed twice' }).expect(200);
    await ctx.http().post(`/v1/admin/payments/${mine.id}/void`).set(auth(a.token)).send({ reason: 'again' }).expect(404);

    await ctx.app.get(RetentionService).run(new Date(second.getTime() + 24 * 3600_000));
    expect(await ctx.prisma.subscription.count({ where: { familyId: f.parent.familyId, status: 'ACTIVE', currentPeriodEnd: { not: null } } })).toBe(0);
    await ctx.prisma.payment.deleteMany({ where: { planCode: code } });
    await ctx.prisma.subscription.deleteMany({ where: { plan: { code } } });
    await ctx.prisma.subscriptionPlan.delete({ where: { code } });
  });

  it('shows ADMIN who controls a phone and from where, without child names', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().post(`/v1/devices/${f.device.deviceId}/find/ring`).set(auth(f.parent.token)).set('User-Agent', 'Dart/3.8 (dart:io)').send({}).expect(200);
    const url = `/v1/admin/families/${f.parent.familyId}/control`;
    const support = await token('SUPPORT');
    await ctx.http().get(url).set(auth(support.token)).expect(403);
    const a = await token('ADMIN');
    const r = (await ctx.http().get(url).set(auth(a.token)).expect(200)).body;
    expect(r.guardians[0]).toMatchObject({ email: f.parent.email, role: 'OWNER' });
    expect(r.devices[0]).toMatchObject({ child: 'Child 1', lostMode: false });
    expect(Array.isArray(r.devices[0].problems)).toBe(true);
    expect(JSON.stringify(r.devices)).not.toMatch(/fcmToken|packageName|latitude/);
    expect(r.actions[0]).toMatchObject({ action: 'DEVICE_RING_REQUESTED', by: f.parent.email, from: 'Parent app' });
    expect(r.actions[0].ip).toBeTruthy();
    expect(JSON.stringify(r)).not.toMatch(/\bAli\b/);
  });

  it('alerts staff outside the panel for a safety complaint, without its text, and reminds while it waits', async () => {
    process.env.SAFETY_ALERT_WEBHOOK_URL = 'https://alerts.test/hook';
    const sent: string[] = [];
    const real = global.fetch;
    jest.spyOn(global, 'fetch').mockImplementation(async (url, init) => {
      if (String(url) !== 'https://alerts.test/hook') return real(url, init);
      sent.push(JSON.parse(String(init!.body)).text);
      return new Response('{}');
    });
    try {
      const f = await familyWithDevice(ctx);
      await ctx.http().post('/v1/device/complaints').set(f.deviceAuth).send({ category: 'OTHER', message: 'just a question' }).expect(201);
      await ctx.http().post('/v1/device/complaints').set(f.deviceAuth).send({ category: 'SAFETY', message: 'private words about home' }).expect(201);
      expect(await waitFor(() => sent.length === 1)).toBe(true);
      expect(sent[0]).toMatch(/safety complaint.*child/);
      expect(sent[0]).not.toMatch(/private words|Ali/);

      const support = await token('SUPPORT');
      const stats = (await ctx.http().get('/v1/admin/stats').set(auth(support.token)).expect(200)).body;
      expect(stats.openSafety).toBeGreaterThanOrEqual(1);

      await ctx.prisma.complaint.updateMany({ where: { childId: { not: null }, category: 'SAFETY', status: 'OPEN' }, data: { createdAt: new Date(Date.now() - 3 * 3600_000) } });
      await ctx.app.get(StaffAlertService).remind();
      expect(sent.at(-1)).toMatch(/still waiting/);
    } finally {
      jest.restoreAllMocks();
      delete process.env.SAFETY_ALERT_WEBHOOK_URL;
    }
  });
});
