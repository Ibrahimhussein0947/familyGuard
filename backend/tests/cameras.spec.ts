import { Classification, ImageClassifier, VISION_CLIENT } from '../src/ai/vision.client';
import { auth, createCtx, Ctx, destroyCtx, registerParent } from './helpers';

class FakeVision implements ImageClassifier {
  model = 'fake-vision';
  next: Classification | null = { kind: 'PERSON', confidence: 90, note: 'A person standing near the front door' };
  calls = 0;
  async classify(): Promise<Classification | null> { this.calls++; return this.next; }
}

const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]); // not a real decodable image; the service never decodes it itself

async function newCamera(ctx: Ctx) {
  const p = await registerParent(ctx);
  const res = await ctx.http().post(`/v1/families/${p.familyId}/cameras`).set(auth(p.token)).send({ name: 'Porch', location: 'Front door' }).expect(201);
  return { parent: p, camera: res.body.camera as { id: string }, connectToken: res.body.connectToken as string };
}

describe('home security cameras', () => {
  let ctx: Ctx; let vision: FakeVision;
  beforeAll(async () => { vision = new FakeVision(); ctx = await createCtx((b) => b.overrideProvider(VISION_CLIENT).useValue(vision)); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('a parent adds a camera and gets a one-time bridge credential, never a stream address', async () => {
    const { parent, camera, connectToken } = await newCamera(ctx);
    expect(connectToken).toHaveLength(64); // 48 random bytes, hex-encoded by CryptoService.token
    const list = (await ctx.http().get(`/v1/families/${parent.familyId}/cameras`).set(auth(parent.token)).expect(200)).body;
    expect(list).toEqual([expect.objectContaining({ id: camera.id, name: 'Porch', status: 'PENDING' })]);
  });

  it('only a member of the family can see or change the camera', async () => {
    const { camera } = await newCamera(ctx);
    const stranger = await registerParent(ctx);
    await ctx.http().patch(`/v1/cameras/${camera.id}`).set(auth(stranger.token)).send({ name: 'x' }).expect(404);
    await ctx.http().delete(`/v1/cameras/${camera.id}`).set(auth(stranger.token)).expect(404);
  });

  it('the bridge exchanges its connect token for an access token and can send a heartbeat and snapshot', async () => {
    const { camera, connectToken } = await newCamera(ctx);
    const r = (await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(200)).body;
    await ctx.http().post('/v1/camera/heartbeat').set(auth(r.accessToken)).expect(200);
    const up = (await ctx.http().post('/v1/camera/snapshot').set(auth(r.accessToken)).attach('image', jpeg, { filename: 's.jpg', contentType: 'image/jpeg' }).expect(200)).body;
    expect(up.kind).toBe('PERSON');
    expect(vision.calls).toBe(1);
  });

  it('camera refresh-token reuse revokes the whole chain, like a device', async () => {
    const { connectToken } = await newCamera(ctx);
    const r1 = (await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(200)).body;
    await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(401);
    await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: r1.refreshToken }).expect(401);
  });

  it('rotating the credential issues a working replacement', async () => {
    const { parent, camera } = await newCamera(ctx);
    const rotated = (await ctx.http().post(`/v1/cameras/${camera.id}/rotate-credential`).set(auth(parent.token)).expect(200)).body;
    await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: rotated.connectToken }).expect(200);
  });

  it('using the old token after rotation looks like theft, so it revokes the replacement too', async () => {
    const { parent, camera, connectToken } = await newCamera(ctx);
    const rotated = (await ctx.http().post(`/v1/cameras/${camera.id}/rotate-credential`).set(auth(parent.token)).expect(200)).body;
    await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(401); // the old, now-revoked token
    await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: rotated.connectToken }).expect(401); // so the parent must rotate again
  });

  it('a PERSON event notifies the guardians, with the image only behind its own endpoint', async () => {
    const { parent, camera, connectToken } = await newCamera(ctx);
    const r = (await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(200)).body;
    await ctx.http().post('/v1/camera/snapshot').set(auth(r.accessToken)).attach('image', jpeg, { filename: 's.jpg', contentType: 'image/jpeg' }).expect(200);

    const notifs = (await ctx.http().get('/v1/notifications?unread=true').set(auth(parent.token)).expect(200)).body;
    expect(notifs.some((n: { type: string }) => n.type === 'CAMERA_ALERT')).toBe(true);

    const events = (await ctx.http().get(`/v1/cameras/${camera.id}/events`).set(auth(parent.token)).expect(200)).body;
    expect(events[0]).toEqual(expect.objectContaining({ kind: 'PERSON', hasImage: true }));
    expect(events[0].note).not.toBe(undefined);

    const img = await ctx.http().get(`/v1/cameras/${camera.id}/events/${events[0].id}/snapshot`).set(auth(parent.token)).expect(200);
    expect(img.headers['content-type']).toContain('image/jpeg');
  });

  it('a second PERSON snapshot within the cooldown window does not alert twice', async () => {
    const { parent, camera, connectToken } = await newCamera(ctx);
    const r = (await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(200)).body;
    await ctx.http().post('/v1/camera/snapshot').set(auth(r.accessToken)).attach('image', jpeg, { filename: 'a.jpg', contentType: 'image/jpeg' }).expect(200);
    await ctx.http().post('/v1/camera/snapshot').set(auth(r.accessToken)).attach('image', jpeg, { filename: 'b.jpg', contentType: 'image/jpeg' }).expect(200);
    const notifs = (await ctx.http().get('/v1/notifications').set(auth(parent.token)).expect(200)).body;
    expect(notifs.filter((n: { type: string }) => n.type === 'CAMERA_ALERT')).toHaveLength(1);
    const events = (await ctx.http().get(`/v1/cameras/${camera.id}/events`).set(auth(parent.token)).expect(200)).body;
    expect(events).toHaveLength(2); // both are still logged in the timeline
  });

  it('turning AI monitoring off for a camera skips classification and never asks the vision client', async () => {
    const { parent, camera, connectToken } = await newCamera(ctx);
    await ctx.http().patch(`/v1/cameras/${camera.id}`).set(auth(parent.token)).send({ aiMonitoringEnabled: false }).expect(200);
    const before = vision.calls;
    const r = (await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(200)).body;
    const up = (await ctx.http().post('/v1/camera/snapshot').set(auth(r.accessToken)).attach('image', jpeg, { filename: 's.jpg', contentType: 'image/jpeg' }).expect(200)).body;
    expect(up.kind).toBe('UNKNOWN');
    expect(vision.calls).toBe(before);
  });

  it('rejects a snapshot that is not a JPEG or PNG, and deleting a camera revokes its credentials', async () => {
    const { parent, camera, connectToken } = await newCamera(ctx);
    const r = (await ctx.http().post('/v1/camera/auth/refresh').send({ refreshToken: connectToken }).expect(200)).body;
    await ctx.http().post('/v1/camera/snapshot').set(auth(r.accessToken)).attach('image', Buffer.from('not an image'), { filename: 's.txt', contentType: 'text/plain' }).expect(400);
    await ctx.http().delete(`/v1/cameras/${camera.id}`).set(auth(parent.token)).expect(200);
    expect(await ctx.prisma.cameraCredential.count({ where: { cameraId: camera.id } })).toBe(0);
  });
});
