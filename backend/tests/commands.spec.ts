import { createVerify, verify, createPublicKey } from 'node:crypto';
import { CommandsService } from '../src/commands/commands.service';
import { CryptoService } from '../src/common/crypto.service';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
let svc: CommandsService;
beforeAll(async () => { ctx = await createCtx(); svc = ctx.app.get(CommandsService); });
afterAll(async () => { await destroyCtx(ctx); });
void createVerify;

const PKG = { packageName: 'com.zhiliaoapp.musically' };
const block = (f: Awaited<ReturnType<typeof familyWithDevice>>, extra: Record<string, string> = {}) =>
  ctx.http().post(`/v1/children/${f.child.id}/apps/block`).set({ ...auth(f.parent.token), ...extra }).send(PKG).expect(200);
const status = (f: Awaited<ReturnType<typeof familyWithDevice>>, id: string) =>
  ctx.http().get(`/v1/commands/${id}`).set(auth(f.parent.token)).expect(200).then((r) => r.body);

describe('command lifecycle', () => {
  it('a new block starts PENDING when push is not accepted (push is not delivery)', async () => {
    const f = await familyWithDevice(ctx, { fcmToken: 'tok-1' });
    ctx.push.accept = false;
    const r = await block(f);
    expect(r.body.commands).toHaveLength(1);
    expect(r.body.commands[0].status).toBe('PENDING');
  });

  it('goes SENT when the push provider accepts, still not EXECUTED', async () => {
    const f = await familyWithDevice(ctx, { fcmToken: 'tok-2' });
    ctx.push.accept = true;
    const r = await block(f);
    ctx.push.accept = false;
    expect(r.body.commands[0].status).toBe('SENT');
  });

  it('full path: PENDING -> SENT (device polls) -> RECEIVED -> EXECUTED with tier and notification', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;

    const pending = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body;
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({ id, type: 'BLOCK_APPLICATION', targetPackage: PKG.packageName });
    expect((await status(f, id)).status).toBe('SENT');

    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'RECEIVED' }).expect(200);
    expect((await status(f, id)).status).toBe('RECEIVED');

    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth)
      .send({ status: 'EXECUTED', result: { verified: true, tier: 'STRONG', detail: 'SUSPENDED_VERIFIED' } }).expect(200);
    const done = await status(f, id);
    expect(done.status).toBe('EXECUTED');
    expect(done.enforcementTier).toBe('STRONG');
    expect(done.logs.map((l: { status: string }) => l.status)).toEqual(['PENDING', 'SENT', 'RECEIVED', 'EXECUTED']);

    const n = await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200);
    expect(n.body.some((x: { type: string }) => x.type === 'RESTRICTION_APPLIED')).toBe(true);
  });

  it('EXECUTED without a verified result is refused (no fake blocking)', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'EXECUTED' }).expect(400);
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'EXECUTED', result: { verified: false } }).expect(400);
    expect((await status(f, id)).status).not.toBe('EXECUTED');
  });

  it('a device cannot report PENDING/SENT/EXPIRED itself', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;
    for (const s of ['PENDING', 'SENT', 'EXPIRED']) {
      await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: s }).expect(400);
    }
  });

  it('FAILED needs a reason code, notifies the parent, and is final', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'FAILED' }).expect(400);
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'FAILED', result: { code: 'PERMISSION_USAGE_ACCESS_MISSING' } }).expect(200);
    const c = await status(f, id);
    expect(c.status).toBe('FAILED');
    expect(c.failureCode).toBe('PERMISSION_USAGE_ACCESS_MISSING');
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'EXECUTED', result: { verified: true, tier: 'BASIC' } }).expect(409);
    const n = await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200);
    expect(n.body.some((x: { type: string }) => x.type === 'RESTRICTION_FAILED')).toBe(true);
  });

  it('device acknowledgements are idempotent (retries after a network drop are safe)', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;
    const ack = () => ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'RECEIVED' });
    await ack().expect(200); await ack().expect(200);
    const ex = () => ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'EXECUTED', result: { verified: true, tier: 'BASIC' } });
    await ex().expect(200); await ex().expect(200);
    expect((await status(f, id)).logs.filter((l: { status: string }) => l.status === 'EXECUTED')).toHaveLength(1);
  });
});

describe('duplicate protection and supersession', () => {
  it('the same Idempotency-Key returns the same command, not a second one', async () => {
    const f = await familyWithDevice(ctx);
    const a = await block(f, { 'Idempotency-Key': 'press-1' });
    const b = await block(f, { 'Idempotency-Key': 'press-1' });
    expect(b.body.commands[0].id).toBe(a.body.commands[0].id);
    expect(await ctx.prisma.remoteCommand.count({ where: { deviceId: f.device.deviceId, type: 'BLOCK_APPLICATION' } })).toBe(1);
  });

  it('concurrent identical requests create exactly one command', async () => {
    const f = await familyWithDevice(ctx);
    const rs = await Promise.all([1, 2, 3, 4].map(() => ctx.http().post(`/v1/children/${f.child.id}/apps/block`).set({ ...auth(f.parent.token), 'Idempotency-Key': 'race' }).send(PKG)));
    expect(rs.every((r) => r.status === 200)).toBe(true);
    expect(await ctx.prisma.remoteCommand.count({ where: { deviceId: f.device.deviceId } })).toBe(1);
  });

  it('a newer unblock supersedes the open block for the same app', async () => {
    const f = await familyWithDevice(ctx);
    const b = (await block(f)).body.commands[0].id;
    const u = (await ctx.http().post(`/v1/children/${f.child.id}/apps/unblock`).set(auth(f.parent.token)).send(PKG).expect(200)).body.commands[0].id;
    expect((await status(f, b)).status).toBe('EXPIRED');
    expect((await status(f, b)).failureCode).toBe('SUPERSEDED');
    expect((await status(f, u)).status).toBe('PENDING');
    const pending = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body;
    expect(pending.map((c: { id: string }) => c.id)).toEqual([u]);
  });
});

describe('expiry, retries, recovery', () => {
  it('commands past expiry are expired by the sweep, notify the parent, and cannot be acknowledged', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;
    await ctx.prisma.remoteCommand.update({ where: { id }, data: { expiresAt: new Date(Date.now() + 500), createdAt: new Date(Date.now() - 60_000) } });
    const r = await svc.sweep(new Date(Date.now() + 5_000));
    expect(r.expired).toBeGreaterThanOrEqual(1);
    const c = await status(f, id);
    expect(c.status).toBe('EXPIRED');
    expect(c.failureCode).toBe('NOT_CONFIRMED_IN_TIME');
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'RECEIVED' }).expect(409);
    const n = await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200);
    expect(n.body.some((x: { title: string }) => x.title === 'Restriction not confirmed')).toBe(true);
  });

  it('expired commands are not served to the device', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;
    await ctx.prisma.remoteCommand.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000), createdAt: new Date(Date.now() - 60_000) } });
    expect((await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body).toHaveLength(0);
  });

  it('the sweep re-sends unacknowledged commands with backoff and stops at the attempt cap', async () => {
    const f = await familyWithDevice(ctx, { fcmToken: 'tok-retry' });
    const id = (await block(f)).body.commands[0].id;
    const pushesFor = () => ctx.push.sent.filter((s) => s.data.commandId === id).length; // the sweep is global: count only this command
    const before = pushesFor();
    let now = Date.now();
    for (let i = 0; i < 8; i++) { now += 61 * 60_000; await ctx.prisma.remoteCommand.updateMany({ where: { id }, data: { expiresAt: new Date(now + 3_600_000) } }); await svc.sweep(new Date(now)); }
    const c = await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id } });
    expect(c.attempts).toBe(5);
    expect(pushesFor() - before).toBe(4); // creation was attempt 1; four retries reach the cap of 5, then it stops
  });

  it('a failed command can be retried as a new command', async () => {
    const f = await familyWithDevice(ctx);
    const id = (await block(f)).body.commands[0].id;
    await ctx.http().post(`/v1/commands/${id}/retry`).set(auth(f.parent.token)).expect(409); // still open
    await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'FAILED', result: { code: 'NOT_DEVICE_OWNER' } }).expect(200);
    const again = (await ctx.http().post(`/v1/commands/${id}/retry`).set(auth(f.parent.token)).expect(200)).body;
    expect(again.id).not.toBe(id);
    expect(again.status).toBe('PENDING');
  });

  it('commands for a device that was offline are delivered when it reconnects, in order', async () => {
    const f = await familyWithDevice(ctx);
    await block(f);
    await ctx.http().post(`/v1/children/${f.child.id}/apps/block`).set(auth(f.parent.token)).send({ packageName: 'com.roblox.client' }).expect(200);
    const pending = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body;
    expect(pending.map((c: { targetPackage: string }) => c.targetPackage)).toEqual([PKG.packageName, 'com.roblox.client']);
  });

  it('a silent device triggers one disconnect notification, not a stream', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.prisma.device.update({ where: { id: f.device.deviceId }, data: { lastSeenAt: new Date(Date.now() - 60 * 60_000) } });
    const a = await svc.sweep(); const b = await svc.sweep();
    expect(a.offlineNotified).toBeGreaterThanOrEqual(1);
    const n = (await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200)).body.filter((x: { type: string }) => x.type === 'DEVICE_DISCONNECTED');
    expect(n).toHaveLength(1);
    void b;
  });
});

describe('command authenticity', () => {
  it('commands carry an Ed25519 signature the device can verify with the key from pairing', async () => {
    const f = await familyWithDevice(ctx);
    await block(f);
    const [cmd] = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body;
    const crypto = ctx.app.get(CryptoService);
    const signed = crypto.canonical({
      id: cmd.id, deviceId: cmd.deviceId, childId: cmd.childId, type: cmd.type, targetPackage: cmd.targetPackage ?? null,
      payload: cmd.payload, expiresAt: new Date(cmd.expiresAt).toISOString(),
    });
    const pub = createPublicKey(f.device.serverPublicKey);
    expect(verify(null, Buffer.from(signed), pub, Buffer.from(cmd.signature, 'base64'))).toBe(true);
    // any tampering (e.g. a different package) breaks it
    const tampered = signed.replace(PKG.packageName, 'com.android.settings');
    expect(verify(null, Buffer.from(tampered), pub, Buffer.from(cmd.signature, 'base64'))).toBe(false);
  });
});
