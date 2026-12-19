import { createHmac, createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { GoogleVerifier } from '../src/auth/google.verifier';
import { auth, createCtx, Ctx, destroyCtx, PASSWORD, registerParent } from './helpers';

const CLIENT = 'test-client-123.apps.googleusercontent.com';
const b64 = (o: object | Buffer) => Buffer.from(Buffer.isBuffer(o) ? o : JSON.stringify(o)).toString('base64url');

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const otherPair = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwkOf = (k: typeof pair, kid: string) => ({ ...(k.publicKey.export({ format: 'jwk' }) as object), kid, alg: 'RS256', use: 'sig' }) as unknown as { kid: string; kty: string; n: string; e: string };

/** Signs a token like Google would. */
function token(claims: Record<string, unknown> = {}, o: { kid?: string; key?: typeof pair; alg?: string } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: o.alg ?? 'RS256', typ: 'JWT', kid: o.kid ?? 'k1' };
  const payload = { iss: 'https://accounts.google.com', aud: CLIENT, sub: 'g-' + randomUUID(), email: `g-${randomUUID().slice(0, 8)}@example.com`, email_verified: true, name: 'Sara Parent', iat: now, exp: now + 3600, ...claims };
  const data = `${b64(header)}.${b64(payload)}`;
  const sig = createSign('RSA-SHA256').update(data).sign((o.key ?? pair).privateKey);
  return `${data}.${b64(sig)}`;
}

let ctx: Ctx;
let verifier: GoogleVerifier;
let fetches = 0;
beforeAll(async () => {
  process.env.GOOGLE_CLIENT_IDS = `${CLIENT}, other-client.apps.googleusercontent.com`;
  ctx = await createCtx();
  verifier = ctx.app.get(GoogleVerifier);
  verifier.fetchJwks = async () => { fetches++; return { keys: [jwkOf(pair, 'k1')], maxAgeS: 3600 }; };
});
afterAll(async () => {
  delete process.env.GOOGLE_CLIENT_IDS;
  await ctx.prisma.user.deleteMany({ where: { email: { in: ctx.emails } } }).catch(() => undefined);
  await destroyCtx(ctx);
});

const google = (body: Record<string, unknown>) => ctx.http().post('/v1/auth/google').send(body);
async function googleAccount(claims: Record<string, unknown> = {}) {
  const t = token(claims);
  const email = (JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()) as { email: string }).email;
  ctx.emails.push(email);
  const r = await google({ idToken: t, guardianConfirmed: true }).expect(200);
  return { t, email, access: r.body.accessToken as string };
}

describe('Google ID token checks', () => {
  it('accepts a good token and returns who it is for', async () => {
    const id = await verifier.verify(token({ sub: 'abc', email: 'Sara@Example.com' }));
    expect(id).toMatchObject({ sub: 'abc', email: 'sara@example.com', emailVerified: true, name: 'Sara Parent' });
  });

  it('accepts any of the configured client ids and refuses every other audience', async () => {
    await verifier.verify(token({ aud: 'other-client.apps.googleusercontent.com' }));
    await expect(verifier.verify(token({ aud: 'someone-elses-app.apps.googleusercontent.com' }))).rejects.toThrow(/could not be checked/);
  });

  it('refuses expired tokens, wrong issuers and unverified emails', async () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    await expect(verifier.verify(token({ exp: past, iat: past - 3600 }))).rejects.toThrow(/could not be checked/);
    await expect(verifier.verify(token({ iss: 'https://evil.example.com' }))).rejects.toThrow(/could not be checked/);
    await expect(verifier.verify(token({ email_verified: false }))).rejects.toThrow(/not verified/);
    await expect(verifier.verify(token({ email: undefined }))).rejects.toThrow(/could not be checked/);
  });

  it('refuses a token signed by someone else, a tampered token and an unknown key id', async () => {
    await expect(verifier.verify(token({}, { key: otherPair }))).rejects.toThrow(/could not be checked/);
    const good = token();
    const [h, p, s] = good.split('.');
    const forged = `${h}.${b64({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), email: 'victim@example.com' })}.${s}`;
    await expect(verifier.verify(forged)).rejects.toThrow(/could not be checked/);
    await expect(verifier.verify(token({}, { kid: 'nope' }))).rejects.toThrow(/could not be checked/);
  });

  it('refuses "alg: none" and an HS256 token signed with the public key (algorithm confusion)', async () => {
    const now = Math.floor(Date.now() / 1000);
    const payload = b64({ iss: 'https://accounts.google.com', aud: CLIENT, sub: 'x', email: 'a@example.com', email_verified: true, iat: now, exp: now + 600 });
    await expect(verifier.verify(`${b64({ alg: 'none', kid: 'k1' })}.${payload}.`)).rejects.toThrow(/could not be checked/);
    const pem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();
    const data = `${b64({ alg: 'HS256', typ: 'JWT', kid: 'k1' })}.${payload}`;
    const hs = createHmac('sha256', pem).update(data).digest('base64url');
    await expect(verifier.verify(`${data}.${hs}`)).rejects.toThrow(/could not be checked/);
    await expect(verifier.verify('not-a-token')).rejects.toThrow(/could not be checked/);
  });

  it('caches Google\'s keys instead of fetching on every sign-in', async () => {
    const v = new GoogleVerifier();
    let n = 0;
    v.fetchJwks = async () => { n++; return { keys: [jwkOf(pair, 'k1')], maxAgeS: 3600 }; };
    await v.verify(token()); await v.verify(token()); await v.verify(token());
    expect(n).toBe(1);
  });

  it('says so plainly when Google cannot be reached, and when sign-in is not set up', async () => {
    const down = new GoogleVerifier();
    down.fetchJwks = async () => { throw new Error('offline'); };
    await expect(down.verify(token())).rejects.toThrow(/Could not reach Google/);
    const saved = process.env.GOOGLE_CLIENT_IDS;
    process.env.GOOGLE_CLIENT_IDS = '';
    try {
      await expect(verifier.verify(token())).rejects.toThrow(/not set up on this server/);
      await google({ idToken: token(), guardianConfirmed: true }).expect(503);
    } finally { process.env.GOOGLE_CLIENT_IDS = saved; }
  });
});

describe('POST /auth/google', () => {
  it('first sign-in needs the guardian declaration, and creates nothing without it', async () => {
    const t = token();
    const email = (JSON.parse(Buffer.from(t.split('.')[1], 'base64url').toString()) as { email: string }).email;
    const r = await google({ idToken: t }).expect(400);
    expect(r.body.error).toBe('GUARDIAN_CONSENT_REQUIRED');
    expect(r.body.email).toBe(email);
    await google({ idToken: t, guardianConfirmed: false }).expect(400);
    expect(await ctx.prisma.user.count({ where: { email } })).toBe(0);
  });

  it('creates a parent, a family and the free plan, with no password, and the tokens work', async () => {
    const { email, access } = await googleAccount({ name: 'Layla Hassan' });
    const me = (await ctx.http().get('/v1/me').set(auth(access)).expect(200)).body;
    expect(me).toMatchObject({ email, displayName: 'Layla Hassan', hasPassword: false, googleLinked: true });
    expect(me.families).toHaveLength(1);
    const u = await ctx.prisma.user.findUniqueOrThrow({ where: { email }, include: { parentProfile: true } });
    expect(u.passwordHash).toBeNull();
    expect(u.emailVerifiedAt).not.toBeNull();
    expect(u.parentProfile?.guardianConfirmedAt).not.toBeNull();
    expect(await ctx.prisma.subscription.count({ where: { familyId: me.families[0].id } })).toBe(1);
    expect((await ctx.prisma.auditLog.findMany({ where: { entityId: u.id, action: 'USER_REGISTERED' } })).length).toBe(1);
  });

  it('signing in again finds the same account without asking for consent again', async () => {
    const sub = 'g-' + randomUUID();
    const first = await googleAccount({ sub });
    const again = await google({ idToken: token({ sub, email: first.email }) }).expect(200);
    const a = (await ctx.http().get('/v1/me').set(auth(first.access)).expect(200)).body.id;
    const b = (await ctx.http().get('/v1/me').set(auth(again.body.accessToken)).expect(200)).body.id;
    expect(a).toBe(b);
    expect(again.body.refreshToken).toBeTruthy();
  });

  it('is matched by Google\'s id, so a changed email on the Google side still signs in', async () => {
    const sub = 'g-' + randomUUID();
    const first = await googleAccount({ sub });
    const r = await google({ idToken: token({ sub, email: 'renamed-' + first.email }) }).expect(200);
    expect(r.body.accessToken).toBeTruthy();
  });

  it('does not sign anyone into an existing password account just because the email matches', async () => {
    const p = await registerParent(ctx);
    const r = await google({ idToken: token({ email: p.email }), guardianConfirmed: true }).expect(409);
    expect(r.body.error).toBe('EMAIL_EXISTS');
    expect(r.body.message).toContain('connect Google in Settings');
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { id: p.userId } })).googleSub).toBeNull();
  });

  it('a suspended account cannot sign in', async () => {
    const sub = 'g-' + randomUUID();
    const a = await googleAccount({ sub });
    await ctx.prisma.user.update({ where: { email: a.email }, data: { status: 'SUSPENDED' } });
    await google({ idToken: token({ sub, email: a.email }) }).expect(401);
  });

  it('rejects junk, and a Google-only account cannot be entered with a password', async () => {
    await google({ idToken: 'short' }).expect(400);
    await google({}).expect(400);
    await google({ idToken: token({ aud: 'nope' }), guardianConfirmed: true }).expect(401);
    const a = await googleAccount();
    await ctx.http().post('/v1/auth/login').send({ email: a.email, password: PASSWORD }).expect(401);
    await ctx.http().post('/v1/auth/login').send({ email: a.email, password: '' }).expect(401); // an empty password never matches an account that has none
  });
});

describe('connecting Google to a password account', () => {
  it('a signed-in parent can link Google, then use either way', async () => {
    const p = await registerParent(ctx);
    const sub = 'g-' + randomUUID();
    const me = (await ctx.http().post('/v1/auth/google/link').set(auth(p.token)).send({ idToken: token({ sub, email: 'any-' + p.email }) }).expect(200)).body;
    expect(me).toMatchObject({ googleLinked: true, hasPassword: true });
    const viaGoogle = await google({ idToken: token({ sub, email: 'any-' + p.email }) }).expect(200);
    expect((await ctx.http().get('/v1/me').set(auth(viaGoogle.body.accessToken)).expect(200)).body.id).toBe(p.userId);
    await ctx.http().post('/v1/auth/login').send({ email: p.email, password: PASSWORD }).expect(200);
  });

  it('a Google account already used by someone else cannot be linked again', async () => {
    const a = await googleAccount();
    const sub = (await ctx.prisma.user.findUniqueOrThrow({ where: { email: a.email } })).googleSub!;
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/auth/google/link').set(auth(p.token)).send({ idToken: token({ sub }) }).expect(409);
    await ctx.http().post('/v1/auth/google/link').send({ idToken: token() }).expect(401);
  });

  it('can be unlinked only while a password exists', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/auth/google/link').set(auth(p.token)).send({ idToken: token() }).expect(200);
    const me = (await ctx.http().delete('/v1/auth/google/link').set(auth(p.token)).expect(200)).body;
    expect(me.googleLinked).toBe(false);
    const g = await googleAccount();
    await ctx.http().delete('/v1/auth/google/link').set(auth(g.access)).expect(400);
  });
});

describe('deleting the account', () => {
  it('a password account still needs its password', async () => {
    const p = await registerParent(ctx);
    await ctx.http().post('/v1/me/delete').set(auth(p.token)).send({}).expect(400);
    await ctx.http().post('/v1/me/delete').set(auth(p.token)).send({ password: 'wrong-password-123' }).expect(400);
    await ctx.http().post('/v1/me/delete').set(auth(p.token)).send({ password: PASSWORD }).expect(200);
  });

  it('a Google-only account must sign in with Google again for the same person', async () => {
    const sub = 'g-' + randomUUID();
    const a = await googleAccount({ sub });
    await ctx.http().post('/v1/me/delete').set(auth(a.access)).send({}).expect(400);
    await ctx.http().post('/v1/me/delete').set(auth(a.access)).send({ password: PASSWORD }).expect(400);
    await ctx.http().post('/v1/me/delete').set(auth(a.access)).send({ idToken: token({ sub: 'someone-else' }) }).expect(400);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { email: a.email } })).status).toBe('ACTIVE');
    await ctx.http().post('/v1/me/delete').set(auth(a.access)).send({ idToken: token({ sub, email: a.email }) }).expect(200);
    expect((await ctx.prisma.user.findUniqueOrThrow({ where: { email: a.email } })).status).toBe('PENDING_DELETION');
  });
});
