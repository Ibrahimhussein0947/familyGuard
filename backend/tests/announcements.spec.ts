import { PassThrough, Duplex } from 'node:stream';
import { MAILER, Mailer, SmtpMailer } from '../src/common/mail.client';
import { auth, createCtx, Ctx, destroyCtx, familyWithDevice, PASSWORD, registerParent, waitFor } from './helpers';

describe('the SMTP client', () => {
  const server = (refuse?: string) => {
    const sent: string[] = [];
    const fromServer = new PassThrough();
    const socket = new Duplex({
      read() {},
      write(chunk, _e, done) {
        const line = chunk.toString();
        sent.push(line);
        const code = refuse && line.startsWith(refuse) ? '550' : line.startsWith('DATA') ? '354' : /^(AUTH|dXNlcg)/.test(line) ? '334' : '250';
        setImmediate(() => fromServer.write(`${code}-x\r\n${code} ok\r\n`));
        done();
      },
    });
    fromServer.on('data', (d) => socket.push(d));
    const mail = new SmtpMailer({ host: 'h', port: 465, user: 'user', pass: 'pw', from: 'a@example.test' }, () => { setImmediate(() => fromServer.write('220 hello\r\n')); return socket; });
    return { mail, sent };
  };

  it('sends a message, reports a refusal and refuses an address that adds commands', async () => {
    const ok = server();
    expect(await ok.mail.send('b@example.test', 'Hi', 'Text')).toBe(true);
    expect(ok.sent.join('')).toContain('RCPT TO:<b@example.test>');
    expect(await server('RCPT').mail.send('b@example.test', 'Hi', 'Text')).toBe(false);
    expect(await server().mail.send('b@example.test>\r\nDATA', 'Hi', 'Text')).toBe(false);
  });
});

describe('announcements', () => {
  let ctx: Ctx;
  const emailed: string[] = [];
  const mail: Mailer = { send: async (to) => { emailed.push(to); return true; } };
  let admin: { Authorization: string };
  const two = process.env.ADMIN_TWO_STEP;
  beforeAll(async () => {
    process.env.ADMIN_TWO_STEP = 'off';
    ctx = await createCtx((b) => b.overrideProvider(MAILER).useValue(mail));
    const p = await registerParent(ctx);
    await ctx.prisma.user.update({ where: { email: p.email }, data: { role: 'ADMIN' } });
    admin = auth((await ctx.http().post('/v1/admin/login').send({ email: p.email, password: PASSWORD }).expect(200)).body.accessToken);
  });
  afterAll(async () => {
    await ctx.prisma.announcement.deleteMany({ where: { title: 'New lessons' } });
    await ctx.prisma.notification.deleteMany({ where: { title: 'New lessons' } });
    await destroyCtx(ctx);
    process.env.ADMIN_TWO_STEP = two;
  });

  it('reaches parents in the app and by email and children through their rules, and only from an admin', async () => {
    const f = await familyWithDevice(ctx);
    const message = { title: 'New lessons', body: 'Maths is ready.', audience: 'EVERYONE', byApp: true, byEmail: true };
    const send = (code: number, body: object, headers = admin) => ctx.http().post('/v1/admin/announcements').set(headers).send(body).expect(code);
    await send(401, message, auth(f.parent.token));
    await send(400, { ...message, byApp: false, byEmail: false });
    const made = (await send(201, message)).body;
    expect(made.parents).toBeGreaterThanOrEqual(1);
    expect(made.childPhones).toBeGreaterThanOrEqual(1);

    expect(await ctx.prisma.notification.count({ where: { userId: f.parent.userId, title: 'New lessons' } })).toBe(1);
    const policy = (await ctx.http().get('/v1/device/policy').set(f.deviceAuth).expect(200)).body;
    expect(policy.announcements).toEqual(expect.arrayContaining([expect.objectContaining({ id: made.id, title: 'New lessons' })]));
    await waitFor(() => emailed.length >= made.parents, 20_000);
    expect(emailed).toHaveLength(made.parents);
  });
});
