import { auth, createCtx, Ctx, destroyCtx, familyWithDevice } from './helpers';
import { commandLabel } from '../src/commands/commands.service';
import { inQuietHours } from '../src/common/time';

let ctx: Ctx;
beforeAll(async () => { ctx = await createCtx(); });
afterAll(async () => { await destroyCtx(ctx); });
beforeEach(() => { ctx.push.notified.length = 0; });

const TOKEN = (s: string) => `fcm-token-${s}-${'x'.repeat(40)}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const patchMe = (token: string, body: object) => ctx.http().patch('/v1/me').set(auth(token)).send(body);

async function executedBlock(f: Awaited<ReturnType<typeof familyWithDevice>>) {
  const r = await ctx.http().post(`/v1/children/${f.child.id}/apps/block`).set(auth(f.parent.token)).send({ packageName: 'com.example.game' }).expect(200);
  const id = r.body.commands[0].id;
  await ctx.http().get('/v1/device/commands/pending').set(f.deviceAuth).expect(200);
  await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'RECEIVED' }).expect(200);
  await ctx.http().post(`/v1/device/commands/${id}/status`).set(f.deviceAuth).send({ status: 'EXECUTED', result: { verified: true, tier: 'BASIC', code: 'OVERLAY_GUARD_ACTIVE' } }).expect(200);
}

/** A window that surely contains "now" in UTC, running past midnight when needed. */
function windowAroundNow() {
  const m = new Date().getUTCHours() * 60 + new Date().getUTCMinutes();
  return { quietFromMinute: (m - 60 + 1440) % 1440, quietToMinute: (m + 60) % 1440 };
}

describe('quiet hours setting', () => {
  it('is off by default, needs both times, and can be cleared', async () => {
    const f = await familyWithDevice(ctx);
    const me = await ctx.http().get('/v1/me').set(auth(f.parent.token)).expect(200);
    expect(me.body.quietFromMinute).toBeNull();
    await patchMe(f.parent.token, { quietFromMinute: 1320 }).expect(400); // only one end
    await patchMe(f.parent.token, { quietFromMinute: 2000, quietToMinute: 400 }).expect(400); // not a time of day
    const ok = await patchMe(f.parent.token, { quietFromMinute: 1320, quietToMinute: 420 }).expect(200);
    expect(ok.body).toMatchObject({ quietFromMinute: 1320, quietToMinute: 420 });
    const off = await patchMe(f.parent.token, { quietFromMinute: null, quietToMinute: null }).expect(200);
    expect(off.body.quietFromMinute).toBeNull();
    expect(off.body.quietToMinute).toBeNull();
  });

  it('understands windows that run past midnight', () => {
    expect(inQuietHours(1320, 420, 1380)).toBe(true); // 23:00
    expect(inQuietHours(1320, 420, 120)).toBe(true); // 02:00
    expect(inQuietHours(1320, 420, 720)).toBe(false); // noon
    expect(inQuietHours(600, 720, 660)).toBe(true);
    expect(inQuietHours(600, 720, 720)).toBe(false);
    expect(inQuietHours(null, null, 100)).toBe(false);
    expect(inQuietHours(500, 500, 500)).toBe(false);
  });
});

describe('quiet hours hold back the phone alert, not the notification', () => {
  it('a routine alert is stored but not pushed during quiet hours, and is pushed otherwise', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put('/v1/notifications/push-token').set(auth(f.parent.token)).send({ token: TOKEN('quiet') }).expect(200);
    await patchMe(f.parent.token, windowAroundNow()).expect(200);
    await executedBlock(f);
    await wait(400);
    expect(ctx.push.notified.some((n) => n.token === TOKEN('quiet'))).toBe(false);
    const list = await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200);
    expect(list.body.some((n: { title: string }) => n.title === 'Change applied')).toBe(true); // still listed in the app

    await patchMe(f.parent.token, { quietFromMinute: null, quietToMinute: null }).expect(200);
    await executedBlock(f);
    await wait(400);
    expect(ctx.push.notified.some((n) => n.token === TOKEN('quiet'))).toBe(true);
  });

  it('an SOS still rings during quiet hours', async () => {
    const f = await familyWithDevice(ctx);
    await ctx.http().put('/v1/notifications/push-token').set(auth(f.parent.token)).send({ token: TOKEN('sos') }).expect(200);
    await patchMe(f.parent.token, windowAroundNow()).expect(200);
    await ctx.http().post('/v1/device/sos').set(f.deviceAuth).send({}).expect(200);
    await wait(400);
    const push = ctx.push.notified.find((n) => n.token === TOKEN('sos'));
    expect(push?.data).toMatchObject({ type: 'SAFETY_ALERT', kind: 'SOS' });
  });
});

describe('plain-language change messages', () => {
  it('a confirmed block says what changed, with no internal code', async () => {
    const f = await familyWithDevice(ctx);
    await executedBlock(f);
    const list = (await ctx.http().get('/v1/notifications').set(auth(f.parent.token)).expect(200)).body as { title: string; body: string }[];
    const n = list.find((x) => x.title === 'Change applied')!;
    expect(n.body).toBe("Blocking com.example.game confirmed on Ali's phone (basic enforcement).");
    expect(n.body).not.toMatch(/BLOCK_APPLICATION|[A-Z]+_[A-Z_]+/);
  });

  it('labels every command in words', () => {
    expect(commandLabel('UPDATE_SCREEN_TIME_LIMIT')).toBe('the new time limits');
    expect(commandLabel('UPDATE_BEDTIME')).toBe('the new bedtime and schedules');
    expect(commandLabel('UNBLOCK_APPLICATION', 'com.x.y')).toBe('allowing com.x.y again');
    expect(commandLabel('SOMETHING_NEW')).toBe('something new');
  });
});
