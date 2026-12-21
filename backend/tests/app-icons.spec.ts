import { createHash } from 'node:crypto';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';

// a 1x1 PNG
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpwEwAAAABJRU5ErkJggg==';
const HASH = createHash('sha256').update(Buffer.from(PNG, 'base64')).digest('hex');

describe('app icons', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await createCtx(); });
  afterAll(async () => { await destroyCtx(ctx); });

  it('a phone sends only missing icons and only its own family sees them', async () => {
    await ctx.prisma.appIcon.deleteMany({ where: { hash: HASH } });
    const f = await familyWithDevice(ctx);
    const other = await familyWithDevice(ctx);
    const send = () => ctx.http().post('/v1/device/apps').set(f.deviceAuth).send({ apps: [{ packageName: 'com.example.game', label: 'Game', iconHash: HASH }] }).expect(200);
    const icons = (body: unknown, who = f) => ctx.http().post('/v1/device/app-icons').set(who.deviceAuth).send(body as object);
    const seen = (token: string) => ctx.http().get(`/v1/children/${f.child.id}/app-icons`).set(auth(token));

    // a phone that never listed the app cannot put a picture in the store
    expect((await icons({ icons: [{ png: PNG }] }, other).expect(200)).body.saved).toBe(0);
    expect((await send()).body.missingIcons).toEqual([HASH]);
    expect((await seen(f.parent.token).expect(200)).body.icons).toEqual({});
    await icons({ icons: [{ png: Buffer.from('not a picture').toString('base64') }] }).expect(400);
    expect((await icons({ icons: [{ png: PNG }] }).expect(200)).body.saved).toBe(1);
    expect((await send()).body.missingIcons).toEqual([]);
    expect((await seen(f.parent.token).expect(200)).body.icons).toEqual({ 'com.example.game': PNG });
    await seen(other.parent.token).expect(404);
  });
});
