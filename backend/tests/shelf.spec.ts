import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent } from './helpers';

describe('class categories and library', () => {
  let ctx: Ctx;
  let admin: { Authorization: string };
  const run = `${Date.now()}`;
  const two = process.env.ADMIN_TWO_STEP;
  const media = process.env.MEDIA_DIR;
  beforeAll(async () => {
    process.env.ADMIN_TWO_STEP = 'off';
    process.env.MEDIA_DIR = join(tmpdir(), `fg-media-${run}`);
    ctx = await createCtx();
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
  });
  afterAll(async () => {
    const ids = (await ctx.prisma.eduResource.findMany({ where: { title: { contains: run } }, select: { id: true } })).map((r) => r.id);
    await ctx.prisma.learningPassage.deleteMany({ where: { resourceId: { in: ids } } });
    await ctx.prisma.eduResource.deleteMany({ where: { id: { in: ids } } });
    await ctx.prisma.classFolder.deleteMany({ where: { name: { contains: run } } });
    await rm(process.env.MEDIA_DIR!, { recursive: true, force: true });
    process.env.ADMIN_TWO_STEP = two;
    process.env.MEDIA_DIR = media;
    await destroyCtx(ctx);
  });

  const post = (path: string, body?: object) => ctx.http().post(`/v1/admin/dataset/${path}`).set(admin).send(body);
  // the first bytes of an MP4 file, then filler
  const video = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftypisom ${run}`), Buffer.alloc(2000, 1)]);
  const send = (folderId: string, grade: string, data: Buffer, title: string) => {
    const req = ctx.http().post('/v1/admin/dataset/media').set(admin);
    const fields = { title: `${title} ${run}`, country: 'Ethiopia', curriculum: 'Test', grade, subject: 'science', topic: 'Cells', category: 'VIDEO', rights: 'OWNED', language: 'en', publisher: 'Us', folderId, notes: `Transcript ${run}: a cell has a nucleus.` };
    for (const [k, v] of Object.entries(fields)) req.field(k, v);
    return req.attach('file', data, 'cells.mp4');
  };

  it('makes categories per class and shows a published video only to that class', async () => {
    const name = `Videos ${run}`;
    const folder = (await post('folders', { grade: 6, name, position: 1 }).expect(201)).body;
    await post('folders', { grade: 6, name: name.toUpperCase() }).expect(409);
    expect((await post('folders/copy', { from: 6, to: [7] }).expect(200)).body.added).toBeGreaterThanOrEqual(1);
    await send(folder.id, '7', video, 'Wrong class').expect(400);
    await send(folder.id, '6', Buffer.from('not a video at all'), 'Not media').expect(400);
    const made = (await send(folder.id, '6', video, 'Cells').expect(201)).body;
    expect(made.status).toBe('NEEDS_REVIEW');

    const f = await familyWithDevice(ctx);
    await ctx.http().put(`/v1/children/${f.child.id}/extras`).set(auth(f.parent.token)).send({ learnEnabled: true }).expect(200);
    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 6 } });
    const shelf = async () => (await ctx.http().get('/v1/device/learn/library').set(f.deviceAuth).expect(200)).body.folders
      .flatMap((x: { name: string; items: { id: string; studied: boolean }[] }) => x.items.map((i) => ({ folder: x.name, ...i }))).filter((i: { id: string }) => i.id === made.id);
    expect(await shelf()).toEqual([]); // not published yet
    await ctx.http().get(`/v1/device/learn/library/${made.id}/media`).set(f.deviceAuth).expect(404);
    await post(`resources/${made.id}/decision`, { decision: 'APPROVE' }).expect(200);
    expect((await post(`resources/${made.id}/publish`).expect(200)).body.passages).toBe(1); // the transcript teaches the tutor

    expect(await shelf()).toMatchObject([{ folder: name, studied: false }]);
    const part = await ctx.http().get(`/v1/device/learn/library/${made.id}/media`).set(f.deviceAuth).set('Range', 'bytes=4-11').expect(206);
    expect(part.headers['content-type']).toBe('video/mp4');
    await ctx.http().get(`/v1/device/learn/library/${made.id}/media`).expect(401);
    await ctx.http().post(`/v1/device/learn/library/${made.id}/studied`).set(f.deviceAuth).expect(200);
    expect((await shelf())[0].studied).toBe(true);
    const dashboard = (await ctx.http().get(`/v1/children/${f.child.id}/learn/dashboard`).set(auth(f.parent.token)).expect(200)).body;
    expect(dashboard.libraryStudied).toBe(1);

    await ctx.prisma.childProfile.update({ where: { id: f.child.id }, data: { grade: 7 } });
    expect(await shelf()).toEqual([]);
  });
});
