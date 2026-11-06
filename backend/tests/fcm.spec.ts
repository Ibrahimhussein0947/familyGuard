import { createVerify, generateKeyPairSync } from 'node:crypto';
import { FcmClient } from '../src/common/fcm.client';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = {
  project_id: 'demo-proj', client_email: 'svc@demo-proj.iam.gserviceaccount.com',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
};

interface Call { url: string; init: { method: string; headers: Record<string, string>; body: string } }
function fakeGoogle(sendStatus = 200, sendBody: unknown = { name: 'projects/demo-proj/messages/1' }) {
  const calls: Call[] = [];
  const state = { status: sendStatus, body: sendBody, authOk: true };
  const http = async (url: string, init: Call['init']) => {
    calls.push({ url, init });
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      return { ok: state.authOk, status: state.authOk ? 200 : 400, json: async () => (state.authOk ? { access_token: `at-${calls.length}`, expires_in: 3600 } : { error: 'invalid_grant' }) };
    }
    return { ok: state.status >= 200 && state.status < 300, status: state.status, json: async () => state.body };
  };
  return { calls, state, http };
}

describe('FcmClient', () => {
  it('signs a valid RS256 service-account JWT for the OAuth exchange', async () => {
    const g = fakeGoogle();
    const c = new FcmClient(account, g.http);
    await c.send('device-token-1', { data: { hint: 'pending-commands' } });
    const form = new URLSearchParams(g.calls[0].init.body);
    expect(form.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    const [h, p, s] = form.get('assertion')!.split('.');
    expect(JSON.parse(Buffer.from(h, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    const claims = JSON.parse(Buffer.from(p, 'base64url').toString());
    expect(claims).toMatchObject({ iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: 'https://oauth2.googleapis.com/token' });
    expect(claims.exp - claims.iat).toBe(3600);
    const ok = createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, Buffer.from(s, 'base64url'));
    expect(ok).toBe(true);
  });

  it('sends a high-priority data message to the project endpoint with the bearer token', async () => {
    const g = fakeGoogle();
    const r = await new FcmClient(account, g.http).send('tok', { data: { commandId: 'c1', hint: 'pending-commands' } });
    expect(r).toBe('ACCEPTED');
    const send = g.calls[1];
    expect(send.url).toBe('https://fcm.googleapis.com/v1/projects/demo-proj/messages:send');
    expect(send.init.headers.Authorization).toBe('Bearer at-1');
    const msg = JSON.parse(send.init.body).message;
    expect(msg).toMatchObject({ token: 'tok', data: { commandId: 'c1', hint: 'pending-commands' }, android: { priority: 'HIGH' } });
    expect(msg.notification).toBeUndefined();
  });

  it('includes a visible notification when asked', async () => {
    const g = fakeGoogle();
    await new FcmClient(account, g.http).send('tok', { notification: { title: 'Restriction applied', body: 'ok' }, data: { type: 'RESTRICTION_APPLIED' } });
    expect(JSON.parse(g.calls[1].init.body).message.notification).toEqual({ title: 'Restriction applied', body: 'ok' });
  });

  it('caches the access token and refreshes it before expiry', async () => {
    const g = fakeGoogle();
    let t = 1_000_000;
    const c = new FcmClient(account, g.http, () => t);
    await c.send('a', { data: {} }); await c.send('b', { data: {} });
    expect(g.calls.filter((x) => x.url.includes('oauth2')).length).toBe(1);
    t += 3600_000 - 30_000; // inside the 60 s safety margin
    await c.send('c', { data: {} });
    expect(g.calls.filter((x) => x.url.includes('oauth2')).length).toBe(2);
  });

  it('reports UNREGISTERED and unknown tokens as INVALID_TOKEN so they can be deleted', async () => {
    const g = fakeGoogle(404, { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } });
    expect(await new FcmClient(account, g.http).send('dead', { data: {} })).toBe('INVALID_TOKEN');
    const g2 = fakeGoogle(400, { error: { status: 'INVALID_ARGUMENT' } });
    expect(await new FcmClient(account, g2.http).send('garbage', { data: {} })).toBe('INVALID_TOKEN');
  });

  it('treats server errors, auth failures and network errors as FAILED, never as invalid', async () => {
    const g = fakeGoogle(503, { error: { status: 'UNAVAILABLE' } });
    expect(await new FcmClient(account, g.http).send('t', { data: {} })).toBe('FAILED');
    const bad = fakeGoogle(); bad.state.authOk = false;
    expect(await new FcmClient(account, bad.http).send('t', { data: {} })).toBe('FAILED');
    const boom = new FcmClient(account, async () => { throw new Error('ECONNRESET'); });
    expect(await boom.send('t', { data: {} })).toBe('FAILED');
  });

  it('drops the cached token on 401 so the next send re-authenticates', async () => {
    const g = fakeGoogle(401, { error: { status: 'UNAUTHENTICATED' } });
    const c = new FcmClient(account, g.http);
    expect(await c.send('t', { data: {} })).toBe('FAILED');
    g.state.status = 200;
    expect(await c.send('t', { data: {} })).toBe('ACCEPTED');
    expect(g.calls.filter((x) => x.url.includes('oauth2')).length).toBe(2);
  });

  it('fromEnv accepts raw JSON or base64 and rejects junk', () => {
    const json = JSON.stringify(account);
    expect(FcmClient.fromEnv(json)).not.toBeNull();
    expect(FcmClient.fromEnv(Buffer.from(json).toString('base64'))).not.toBeNull();
    expect(FcmClient.fromEnv(undefined)).toBeNull();
    expect(FcmClient.fromEnv('not json')).toBeNull();
    expect(FcmClient.fromEnv(JSON.stringify({ project_id: 'x' }))).toBeNull();
  });
});
