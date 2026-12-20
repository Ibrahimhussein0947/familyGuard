import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { CommandsService } from '../src/commands/commands.service';
import { RetentionService } from '../src/retention/retention.service';
import { blockers, clampSeconds, failureText, sniffMedia } from '../src/remote-camera/remote-camera-rules';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });

type F = Awaited<ReturnType<typeof familyWithDevice>>;
const dev = (f: F) => f.device.deviceId;
const p = (f: F) => auth(f.parent.token);
const jpeg = (n = 3000) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(n)]);
const mp4 = (n = 5000) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom'), randomBytes(n)]);
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const kindOf = (n: { data: unknown }) => (n.data as { kind?: string } | null)?.kind;
const alerts = async (f: F, kind: string) => (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } })).filter((n) => kindOf(n) === kind);

const guardianOn = (f: F, body: object = {}) => ctx.http().put(`/v1/children/${f.child.id}/remote-camera`).set(p(f)).send({ enabled: true, ...body });
const phone = (f: F, body: object = {}) => ctx.http().post('/v1/device/heartbeat').set(f.deviceAuth).send({ cameraConsent: true, cameraPermission: true, cameraFront: true, cameraBack: true, ...body });
const status = async (f: F) => (await ctx.http().get(`/v1/devices/${dev(f)}/remote-camera`).set(p(f)).expect(200)).body;
const ask = (f: F, body: object) => ctx.http().post(`/v1/devices/${dev(f)}/remote-camera/capture`).set(p(f)).send(body);
const report = (f: F, id: string, st: string, result: object = {}) => ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: st, result });
const upload = (f: F, commandId: string, file: Buffer, sum = sha(file), extra = '') =>
  ctx.http().post(`/v1/device/remote-media/${commandId}?sha256=${sum}${extra}`).set(f.deviceAuth).attach('media', file, { filename: 'm', contentType: 'application/octet-stream' });
/** A family whose phone has everything switched on and is ready for a request. */
async function ready(opts: object = {}) { const f = await familyWithDevice(ctx); await guardianOn(f, opts).expect(200); await phone(f).expect(201).catch(() => undefined); await phone(f); return f; }
async function asked(f: F, body: object = { kind: 'PHOTO', facing: 'FRONT' }) {
  const c = (await ask(f, body).expect(200)).body;
  await report(f, c.id, 'RECEIVED').expect(200);
  return c as { id: string };
}

describe('the rules that need no database', () => {
  it('reads what a file really is from its first bytes, not from what the sender says', () => {
    expect(sniffMedia(jpeg())?.kind).toBe('PHOTO');
    expect(sniffMedia(mp4())?.kind).toBe('VIDEO');
    expect(sniffMedia(Buffer.from('<html>hello there</html>'))).toBeNull();
    expect(sniffMedia(Buffer.alloc(0))).toBeNull();
  });
  it('keeps a video between the minimum and what the guardian allowed', () => {
    expect(clampSeconds(undefined, 15)).toBe(10);
    expect(clampSeconds(1, 15)).toBe(3);
    expect(clampSeconds(60, 15)).toBe(15);
    expect(clampSeconds(30, 120)).toBe(30);
    expect(clampSeconds(200, 120)).toBe(60);
  });
  it('lists everything that stops a request, in words a parent can act on', () => {
    const on = { enabled: true, maxVideoSeconds: 15 };
    const ph = { status: 'ACTIVE', cameraConsent: true, cameraPermission: true, cameraFront: true, cameraBack: false };
    expect(blockers(on, ph, 'Ali')).toEqual([]);
    expect(blockers(null, ph, 'Ali')[0].code).toBe('FEATURE_OFF');
    expect(blockers(on, { ...ph, cameraConsent: false }, 'Ali')[0]).toMatchObject({ code: 'CHILD_HAS_NOT_ALLOWED' });
    expect(blockers(on, { ...ph, cameraPermission: false }, 'Ali')[0].code).toBe('CAMERA_PERMISSION_MISSING');
    expect(blockers(on, { ...ph, cameraFront: false }, 'Ali')[0].code).toBe('NO_CAMERA');
    expect(blockers(on, { ...ph, status: 'UNPAIRED' }, 'Ali')[0].code).toBe('DEVICE_NOT_PAIRED');
  });
  it('turns a phone reason into a sentence, and never hides an unknown one', () => {
    expect(failureText('BLOCKED_BY_ANDROID')).toMatch(/Android/);
    expect(failureText('SOMETHING_NEW')).toContain('SOMETHING_NEW');
    expect(failureText(undefined)).toMatch(/no reason/);
  });
});

describe('who may ask, and when', () => {
  it('is off by default: nothing is sent and the screen says why', async () => {
    const f = await familyWithDevice(ctx);
    await phone(f);
    const s = await status(f);
    expect(s.settings.enabled).toBe(false);
    expect(s.ready).toBe(false);
    expect(s.blockers.map((b: { code: string }) => b.code)).toContain('FEATURE_OFF');
    const r = await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(409);
    expect(r.body.error).toBe('FEATURE_OFF');
    expect(await ctx.prisma.remoteCommand.count({ where: { deviceId: dev(f), type: { in: ['CAPTURE_PHOTO', 'RECORD_VIDEO'] } } })).toBe(0);
  });

  it('needs the guardian AND the child: a guardian cannot switch on the child\'s side', async () => {
    const f = await familyWithDevice(ctx);
    await guardianOn(f).expect(200);
    expect((await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(409)).body.error).toBe('CHILD_HAS_NOT_ALLOWED');
    await phone(f, { cameraPermission: false });
    expect((await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(409)).body.error).toBe('CAMERA_PERMISSION_MISSING');
    await phone(f);
    expect((await status(f)).ready).toBe(true);
    // the heartbeat is the phone's own word: a guardian's token cannot report consent for it
    await ctx.http().post('/v1/device/heartbeat').set(p(f)).send({ cameraConsent: true }).expect(401);
  });

  it('a request is a signed, short-lived command naming who asked, and it is audited', async () => {
    const f = await ready();
    const c = (await ask(f, { kind: 'PHOTO', facing: 'BACK' }).expect(200)).body;
    expect(c).toMatchObject({ type: 'CAPTURE_PHOTO', status: expect.stringMatching(/PENDING|SENT/) });
    const row = await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: c.id } });
    expect(row.signature).toBeTruthy();
    expect(row.payload).toMatchObject({ kind: 'PHOTO', facing: 'BACK', requestedBy: expect.any(String) });
    const minutes = (row.expiresAt.getTime() - row.createdAt.getTime()) / 60_000;
    expect(minutes).toBeGreaterThan(4); expect(minutes).toBeLessThanOrEqual(5.1);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'REMOTE_PHOTO_REQUESTED', entityId: dev(f) } })).toBe(1);
  });

  it('refuses a camera the phone does not have, and clamps a video to what the guardian allowed', async () => {
    const f = await ready({ maxVideoSeconds: 8 });
    await phone(f, { cameraFront: false });
    expect((await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(409)).body.error).toBe('NO_FRONT_CAMERA');
    const v = (await ask(f, { kind: 'VIDEO', facing: 'BACK', seconds: 60 }).expect(200)).body;
    expect((await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: v.id } })).payload).toMatchObject({ seconds: 8 });
    await ask(f, { kind: 'VIDEO', facing: 'BACK', seconds: 2 }).expect(400); // too short is refused before anything else is looked at
  });

  it('validates the body', async () => {
    const f = await ready();
    await ask(f, { kind: 'AUDIO', facing: 'FRONT' }).expect(400);
    await ask(f, { kind: 'PHOTO', facing: 'SIDE' }).expect(400);
    await ask(f, { kind: 'VIDEO', facing: 'FRONT', seconds: 600 }).expect(400);
    await ask(f, { kind: 'PHOTO', facing: 'FRONT', extra: 1 }).expect(400);
  });

  it('only one request at a time, and a guardian can cancel it', async () => {
    const f = await ready();
    const first = (await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(200)).body;
    expect((await ask(f, { kind: 'VIDEO', facing: 'FRONT' }).expect(409)).body.error).toBe('ALREADY_IN_PROGRESS');
    await ctx.http().post(`/v1/remote-camera/requests/${first.id}/cancel`).set(p(f)).expect(200);
    expect((await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: first.id } })).status).toBe('EXPIRED');
    await ask(f, { kind: 'VIDEO', facing: 'FRONT' }).expect(200);
  });

  it('at most 12 requests an hour for one phone', async () => {
    const f = await ready();
    const rows = Array.from({ length: 12 }, () => ({ id: randomUUID(), deviceId: dev(f), childId: f.child.id, issuedBy: f.parent.userId, type: 'CAPTURE_PHOTO' as const, status: 'EXECUTED' as const, completedAt: new Date(), idempotencyKey: randomUUID(), expiresAt: new Date(Date.now() + 60_000), signature: 'x', payload: {} }));
    await ctx.prisma.remoteCommand.createMany({ data: rows });
    const r = await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(429);
    expect(r.body.error).toBe('TOO_MANY_REQUESTS');
    expect((await status(f)).requestsLeftThisHour).toBe(0);
  });

  it('turning it off withdraws what is waiting; turning it on and off is sent to the phone in the signed policy', async () => {
    const f = await ready();
    const c = (await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(200)).body;
    const off = (await ctx.http().put(`/v1/children/${f.child.id}/remote-camera`).set(p(f)).send({ enabled: false }).expect(200)).body;
    expect(off.commands[0].type).toBe('UPDATE_REMOTE_CAMERA');
    expect((await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('EXPIRED');
    const policy = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(policy.remoteCamera).toEqual({ enabled: false, maxVideoSeconds: 15 });
    await guardianOn(f, { maxVideoSeconds: 20 }).expect(200);
    expect((await ctx.http().get('/v1/device/policy').set(f.deviceAuth)).body.remoteCamera).toEqual({ enabled: true, maxVideoSeconds: 20 });
    await ctx.http().put(`/v1/children/${f.child.id}/remote-camera`).set(p(f)).send({ enabled: true, maxVideoSeconds: 90 }).expect(400);
  });

  it('the child switching it off on the phone tells the guardians and withdraws what is waiting', async () => {
    const f = await ready();
    const c = (await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(200)).body;
    await phone(f, { cameraConsent: false });
    expect((await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('EXPIRED');
    const a = await alerts(f, 'REMOTE_CAMERA_OFF');
    expect(a).toHaveLength(1);
    expect(a[0].body).toMatch(/switched the remote camera off/);
    await phone(f, { cameraConsent: false }); // reporting "off" again is not a new event
    expect(await alerts(f, 'REMOTE_CAMERA_OFF')).toHaveLength(1);
    expect((await status(f)).blockers[0].code).toBe('CHILD_HAS_NOT_ALLOWED');
  });
});

describe('getting the file to the parent', () => {
  it('photo: the phone uploads, the file is stored encrypted, and only the family can read it back unchanged', async () => {
    const f = await ready();
    const c = await asked(f);
    const photo = jpeg(20_000);
    const up = (await upload(f, c.id, photo).expect(200)).body;
    expect(up).toMatchObject({ duplicate: false });
    await report(f, c.id, 'EXECUTED', { verified: true, code: 'PHOTO_TAKEN' }).expect(200);

    const row = await ctx.prisma.remoteMedia.findUniqueOrThrow({ where: { id: up.id } });
    expect(row.sizeBytes).toBe(photo.length);
    expect(Buffer.from(row.data).includes(photo.subarray(0, 64))).toBe(false); // never stored as the plain file
    expect(Buffer.from(row.data).length).toBeGreaterThan(photo.length);

    const list = (await ctx.http().get(`/v1/devices/${dev(f)}/remote-camera/media`).set(p(f)).expect(200)).body;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: up.id, kind: 'PHOTO', facing: 'FRONT', mimeType: 'image/jpeg', viewedAt: null });
    expect(list[0].data).toBeUndefined();

    const got = await ctx.http().get(`/v1/remote-camera/media/${up.id}/file`).set(p(f)).buffer(true).parse((res, cb) => { const ch: Buffer[] = []; res.on('data', (d: Buffer) => ch.push(d)); res.on('end', () => cb(null, Buffer.concat(ch))); }).expect(200);
    expect(got.headers['content-type']).toMatch(/image\/jpeg/);
    expect(got.headers['cache-control']).toBe('no-store');
    expect(Buffer.compare(got.body as Buffer, photo)).toBe(0);
    expect((await ctx.prisma.remoteMedia.findUniqueOrThrow({ where: { id: up.id } })).viewedAt).not.toBeNull();
    expect(await ctx.prisma.auditLog.count({ where: { action: 'REMOTE_MEDIA_VIEWED', entityId: up.id } })).toBe(1);
    expect(await alerts(f, 'REMOTE_MEDIA')).toHaveLength(1);
    expect((await status(f)).recent[0]).toMatchObject({ kind: 'PHOTO', status: 'EXECUTED', mediaId: up.id });
  });

  it('video is accepted as MP4 and keeps its length', async () => {
    const f = await ready();
    const c = await asked(f, { kind: 'VIDEO', facing: 'BACK', seconds: 5 });
    const v = mp4(60_000);
    const up = (await upload(f, c.id, v, sha(v), '&durationMs=5100').expect(200)).body;
    const m = (await ctx.http().get(`/v1/devices/${dev(f)}/remote-camera/media`).set(p(f)).expect(200)).body[0];
    expect(m).toMatchObject({ id: up.id, kind: 'VIDEO', mimeType: 'video/mp4', durationMs: 5100, facing: 'BACK' });
  });

  it('refuses damaged, mislabelled, oversized or unexpected files', async () => {
    const f = await ready();
    const c = await asked(f);
    const photo = jpeg();
    expect((await upload(f, c.id, photo, sha(jpeg())).expect(400)).body.message).toMatch(/checksum/);
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    await upload(f, c.id, html).expect(400);
    const video = mp4();
    expect((await upload(f, c.id, video).expect(400)).body.message).toMatch(/JPEG/);
    await upload(f, c.id, photo, 'nothex').expect(400);
    expect(await ctx.prisma.remoteMedia.count({ where: { deviceId: dev(f) } })).toBe(0);
    await upload(f, c.id, photo).expect(200); // the request is still open: a good file is accepted afterwards
  });

  it('done means the file arrived: a phone cannot claim success without uploading', async () => {
    const f = await ready();
    const c = await asked(f);
    const r = await report(f, c.id, 'EXECUTED', { verified: true, code: 'PHOTO_TAKEN' }).expect(400);
    expect(r.body.message).toMatch(/uploaded/);
  });

  it('a retry after a lost answer is not stored twice, but a different file for the same request is refused', async () => {
    const f = await ready();
    const c = await asked(f);
    const photo = jpeg();
    const first = (await upload(f, c.id, photo).expect(200)).body;
    const again = (await upload(f, c.id, photo).expect(200)).body;
    expect(again).toMatchObject({ id: first.id, duplicate: true });
    await upload(f, c.id, jpeg()).expect(409);
    expect(await ctx.prisma.remoteMedia.count({ where: { commandId: c.id } })).toBe(1);
  });

  it('no upload for a request that is closed, was withdrawn, is not a capture, or belongs to another phone', async () => {
    const f = await ready(); const g = await ready();
    const c = await asked(f);
    await ctx.http().post(`/v1/remote-camera/requests/${c.id}/cancel`).set(p(f)).expect(200);
    expect((await upload(f, c.id, jpeg()).expect(409)).body.error).toBe('COMMAND_NOT_OPEN');
    const live = await asked(f);
    await upload(g, live.id, jpeg()).expect(404); // another family's phone
    const other = await ctx.prisma.remoteCommand.create({ data: { deviceId: dev(f), childId: f.child.id, issuedBy: f.parent.userId, type: 'REQUEST_USAGE_SYNC', idempotencyKey: randomUUID(), expiresAt: new Date(Date.now() + 60_000), signature: 'x', payload: {}, status: 'RECEIVED' } });
    await upload(f, other.id, jpeg()).expect(404);
    await ctx.http().post(`/v1/device/remote-media/${live.id}?sha256=${sha(jpeg())}`).set(f.deviceAuth).expect(400); // no file at all
    await ctx.http().post(`/v1/device/remote-media/${live.id}?sha256=${sha(jpeg())}`).set(p(f)).attach('media', jpeg(), 'm').expect(401); // a guardian's token is not a phone's
  });

  it('if a guardian turned it off while the phone was capturing, the file is refused and nothing is kept', async () => {
    const f = await ready();
    const c = await asked(f);
    await ctx.prisma.remoteCameraSettings.update({ where: { childId: f.child.id }, data: { enabled: false } });
    expect((await upload(f, c.id, jpeg()).expect(409)).body.error).toBe('FEATURE_OFF');
    expect(await ctx.prisma.remoteMedia.count({ where: { deviceId: dev(f) } })).toBe(0);
  });

  it('a guardian can delete a file; it is gone and the deletion is audited', async () => {
    const f = await ready();
    const c = await asked(f);
    const up = (await upload(f, c.id, jpeg()).expect(200)).body;
    await ctx.http().delete(`/v1/remote-camera/media/${up.id}`).set(p(f)).expect(200);
    await ctx.http().get(`/v1/remote-camera/media/${up.id}/file`).set(p(f)).expect(404);
    expect(await ctx.prisma.auditLog.count({ where: { action: 'REMOTE_MEDIA_DELETED', entityId: up.id } })).toBe(1);
  });

  it('keeps a family under its storage limit by dropping its oldest files first', async () => {
    const f = await ready();
    const mk = (days: number) => ({ id: randomUUID(), deviceId: dev(f), childId: f.child.id, commandId: randomUUID(), kind: 'PHOTO' as const, facing: 'FRONT' as const, mimeType: 'image/jpeg', sizeBytes: 150_000_000, sha256: 'a'.repeat(64), data: Buffer.from([1]), expiresAt: new Date(Date.now() + 86400_000), createdAt: new Date(Date.now() - days * 86400_000) });
    const old = mk(3), newer = mk(2);
    await ctx.prisma.remoteMedia.createMany({ data: [old, newer] });
    const c = await asked(f);
    await upload(f, c.id, jpeg()).expect(200);
    expect(await ctx.prisma.remoteMedia.findUnique({ where: { id: old.id } })).toBeNull();
    expect(await ctx.prisma.remoteMedia.findUnique({ where: { id: newer.id } })).not.toBeNull();
  });
});

describe('when it goes wrong', () => {
  it('a phone that could not do it says why, in plain words, to the parent', async () => {
    const f = await ready();
    const c = await asked(f);
    await report(f, c.id, 'FAILED', { verified: false, code: 'BLOCKED_BY_ANDROID' }).expect(200);
    const a = await alerts(f, 'REMOTE_CAMERA_FAILED');
    expect(a).toHaveLength(1);
    expect(a[0].body).toMatch(/Android did not let the app open the camera/);
    const s = await status(f);
    expect(s.recent[0]).toMatchObject({ status: 'FAILED', failureCode: 'BLOCKED_BY_ANDROID' });
    expect(s.recent[0].failureText).toMatch(/managed mode/);
    expect(s.requestsLeftThisHour).toBe(11);
  });

  it('a phone that never answers: the request gives up after a few minutes and the parent is told', async () => {
    const f = await ready();
    const c = (await ask(f, { kind: 'VIDEO', facing: 'FRONT' }).expect(200)).body;
    await ctx.app.get(CommandsService).sweep(new Date(Date.now() + 6 * 60_000));
    expect((await ctx.prisma.remoteCommand.findUniqueOrThrow({ where: { id: c.id } })).status).toBe('EXPIRED');
    expect((await alerts(f, 'REMOTE_CAMERA_UNANSWERED'))[0].body).toMatch(/did not answer/);
    const s = await status(f);
    expect(s.recent[0].failureText).toMatch(/did not answer in time/);
    await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(200); // free to ask again
  });

  it('an offline phone is reported as offline, with what will happen to a request', async () => {
    const f = await ready();
    await ctx.prisma.device.update({ where: { id: dev(f) }, data: { lastSeenAt: new Date(Date.now() - 60 * 60_000) } });
    const s = await status(f);
    expect(s.device.online).toBe(false);
    expect(s.offlineNote).toMatch(/waits up to 5 minutes/);
    expect((await ask(f, { kind: 'PHOTO', facing: 'FRONT' }).expect(200)).body.online).toBe(false);
  });
});

describe('privacy between families, and keeping files only as long as promised', () => {
  it("another family's guardian cannot see, ask, read, cancel or delete anything", async () => {
    const f = await ready(); const other = await familyWithDevice(ctx);
    const c = await asked(f);
    const up = (await upload(f, c.id, jpeg()).expect(200)).body;
    const o = p(other);
    await ctx.http().get(`/v1/devices/${dev(f)}/remote-camera`).set(o).expect(404);
    await ctx.http().post(`/v1/devices/${dev(f)}/remote-camera/capture`).set(o).send({ kind: 'PHOTO', facing: 'FRONT' }).expect(404);
    await ctx.http().get(`/v1/devices/${dev(f)}/remote-camera/media`).set(o).expect(404);
    await ctx.http().get(`/v1/remote-camera/media/${up.id}/file`).set(o).expect(404);
    await ctx.http().delete(`/v1/remote-camera/media/${up.id}`).set(o).expect(404);
    await ctx.http().post(`/v1/remote-camera/requests/${c.id}/cancel`).set(o).expect(404);
    await ctx.http().put(`/v1/children/${f.child.id}/remote-camera`).set(o).send({ enabled: false }).expect(404);
    await ctx.http().get(`/v1/devices/${dev(f)}/remote-camera`).expect(401);
  });

  it('files are deleted when their retention time is over, and the guardian chose how long that is', async () => {
    const f = await ready({ retentionDays: 2 });
    const c = await asked(f);
    const up = (await upload(f, c.id, jpeg()).expect(200)).body;
    const row = await ctx.prisma.remoteMedia.findUniqueOrThrow({ where: { id: up.id } });
    const days = (row.expiresAt.getTime() - row.createdAt.getTime()) / 86400_000;
    expect(days).toBeGreaterThan(1.99); expect(days).toBeLessThan(2.01);
    await ctx.app.get(RetentionService).run(new Date(Date.now() + 3 * 86400_000));
    expect(await ctx.prisma.remoteMedia.findUnique({ where: { id: up.id } })).toBeNull();
  });

  it('an expired file that is still in the table cannot be read', async () => {
    const f = await ready();
    const c = await asked(f);
    const up = (await upload(f, c.id, jpeg()).expect(200)).body;
    await ctx.prisma.remoteMedia.update({ where: { id: up.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await ctx.http().get(`/v1/remote-camera/media/${up.id}/file`).set(p(f)).expect(410);
    expect(await ctx.http().get(`/v1/devices/${dev(f)}/remote-camera/media`).set(p(f)).then((r) => r.body)).toHaveLength(0);
  });

  it('removing the child removes its files', async () => {
    const f = await ready();
    const c = await asked(f);
    await upload(f, c.id, jpeg()).expect(200);
    await ctx.prisma.childProfile.delete({ where: { id: f.child.id } });
    expect(await ctx.prisma.remoteMedia.count({ where: { childId: f.child.id } })).toBe(0);
  });
});

describe('the setting reaches the phone', () => {
  it('a phone that cannot apply it (an old app) says so to the parent; one that can stays quiet', async () => {
    const f = await ready();
    const pending = (await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200)).body as { id: string; type: string }[];
    const setting = pending.find((c) => c.type === 'UPDATE_REMOTE_CAMERA')!;
    await report(f, setting.id, 'RECEIVED').expect(200);
    await report(f, setting.id, 'FAILED', { verified: false, code: 'UNSUPPORTED_COMMAND' }).expect(200);
    const n = (await ctx.prisma.notification.findMany({ where: { userId: f.parent.userId } })).filter((x) => x.type === 'RESTRICTION_FAILED');
    expect(n.some((x) => /remote camera setting/.test(x.body))).toBe(true);
  });
});
