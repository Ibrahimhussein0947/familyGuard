import { randomUUID } from 'node:crypto';
import { hash } from '@node-rs/argon2';
import { ReleaseService } from '../src/devices/release.service';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD } from './helpers';

describe('admin releases a phone for a parent who cannot', () => {
  let ctx: Ctx;
  beforeAll(async () => { delete process.env.ADMIN_TWO_STEP; ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  async function staff(role: 'ADMIN' | 'SUPPORT') {
    const email = `r-${randomUUID().slice(0, 10)}@test.dev`;
    ctx.emails.push(email);
    await ctx.prisma.user.create({ data: { email, role, passwordHash: await hash(PASSWORD) } });
    return (await ctx.http().post('/v1/admin/login').send({ email, password: PASSWORD }).expect(200)).body.accessToken as string;
  }
  const releases = () => ctx.app.get(ReleaseService);
  const status = async (id: string) => (await ctx.prisma.device.findUniqueOrThrow({ where: { id } })).status;
  const day = () => new Date(Date.now() + 24 * 3600_000 + 60_000);

  it('waits 24 hours, can be cancelled by the parent, then releases', async () => {
    const f = await familyWithDevice(ctx);
    const other = await familyWithDevice(ctx);
    const admin = await staff('ADMIN');
    const url = `/v1/admin/families/${f.parent.familyId}/devices/${f.device.deviceId}/release`;
    const body = { requesterEmail: f.parent.email, checked: 'Wrote from the account email and named the child' };

    const support = await staff('SUPPORT');
    await ctx.http().post(url).set(auth(support)).send(body).expect(403);
    await ctx.http().post(url).set(auth(f.parent.token)).send(body).expect(401);
    await ctx.http().post(url).set(auth(admin)).send({ ...body, requesterEmail: other.parent.email }).expect(400);
    await ctx.http().post(url).set(auth(admin)).send({ requesterEmail: f.parent.email }).expect(400);
    await ctx.http().post(`/v1/admin/families/${f.parent.familyId}/devices/${other.device.deviceId}/release`).set(auth(admin)).send(body).expect(404);

    const first = (await ctx.http().post(url).set(auth(admin)).send(body).expect(200)).body;
    await ctx.http().post(url).set(auth(admin)).send(body).expect(409);
    await releases().releaseDue(); // too early
    expect(await status(f.device.deviceId)).toBe('ACTIVE');
    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, title: 'FamilyGuard support will release a phone' } })).toBe(1);

    const list = (await ctx.http().get(`/v1/families/${f.parent.familyId}/releases`).set(auth(f.parent.token)).expect(200)).body;
    expect(list).toHaveLength(1);
    await ctx.http().get(`/v1/families/${f.parent.familyId}/releases`).set(auth(other.parent.token)).expect(404);
    await ctx.http().post(`/v1/releases/${first.id}/cancel`).set(auth(other.parent.token)).expect(404);
    await ctx.http().post(`/v1/releases/${first.id}/cancel`).set(auth(f.parent.token)).expect(200);
    await releases().releaseDue(day());
    expect(await status(f.device.deviceId)).toBe('ACTIVE');

    await ctx.http().post(url).set(auth(admin)).send(body).expect(200);
    await releases().releaseDue(day());
    expect(await status(f.device.deviceId)).toBe('UNPAIRED');
    expect(await status(other.device.deviceId)).toBe('ACTIVE');
    await ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({}).expect(401); // the phone learns it is released
    expect(await ctx.prisma.auditLog.count({ where: { familyId: f.parent.familyId, action: 'ADMIN_RELEASE_DONE' } })).toBe(1);
  });
});
