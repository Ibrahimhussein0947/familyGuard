import { createSign } from 'node:crypto';

export interface FcmServiceAccount { project_id: string; client_email: string; private_key: string }

export type FcmResult = 'ACCEPTED' | 'INVALID_TOKEN' | 'FAILED';

export interface FcmMessage {
  /** Data-only messages wake the app silently; add `notification` for something the user should see. */
  data?: Record<string, string>;
  notification?: { title: string; body: string };
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

/** A child's SOS rings on its own loud channel; the parent app creates both channels (MainActivity.kt). */
function androidOptions(msg: FcmMessage) {
  if (!msg.notification) return { priority: 'HIGH' };
  return { priority: 'HIGH', notification: { channel_id: msg.data?.kind === 'SOS' ? 'sos' : 'alerts' } };
}

/**
 * Minimal Firebase Cloud Messaging HTTP v1 client (no firebase-admin dependency):
 * service-account JWT -> OAuth access token (cached) -> messages:send.
 * It never throws for provider problems; it reports ACCEPTED / INVALID_TOKEN / FAILED so callers can prune dead tokens.
 */
export class FcmClient {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly account: FcmServiceAccount,
    private readonly http: Fetch = (url, init) => fetch(url, init) as ReturnType<Fetch>,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Parse FCM_SERVICE_ACCOUNT_JSON (raw JSON or base64 of it). Returns null when not configured or malformed. */
  static fromEnv(raw: string | undefined): FcmClient | null {
    if (!raw) return null;
    try {
      const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
      const a = JSON.parse(text) as FcmServiceAccount;
      if (!a.project_id || !a.client_email || !a.private_key) return null;
      return new FcmClient(a);
    } catch { return null; }
  }

  private b64url(v: Buffer | string) { return Buffer.from(v).toString('base64url'); }

  private async accessToken(): Promise<string> {
    const t = this.now();
    if (this.token && this.token.expiresAt - 60_000 > t) return this.token.value;
    const iat = Math.floor(t / 1000);
    const claims = {
      iss: this.account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token', iat, exp: iat + 3600,
    };
    const unsigned = `${this.b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${this.b64url(JSON.stringify(claims))}`;
    const signature = createSign('RSA-SHA256').update(unsigned).sign(this.account.private_key);
    const res = await this.http('https://oauth2.googleapis.com/token', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${unsigned}.${this.b64url(signature)}`,
    });
    const body = await res.json();
    if (!res.ok || !body.access_token) throw new Error(`FCM auth failed (${res.status})`);
    this.token = { value: body.access_token, expiresAt: t + (Number(body.expires_in) || 3600) * 1000 };
    return this.token.value;
  }

  async send(deviceToken: string, msg: FcmMessage): Promise<FcmResult> {
    try {
      const bearer = await this.accessToken();
      const res = await this.http(`https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`, {
        method: 'POST', headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: { token: deviceToken, data: msg.data, notification: msg.notification, android: androidOptions(msg) } }),
      });
      if (res.ok) return 'ACCEPTED';
      if (res.status === 401) this.token = null; // expired or revoked: fetch a new one next time
      const err = await res.json().catch(() => ({}));
      const code: string = err?.error?.details?.find?.((d: any) => d.errorCode)?.errorCode ?? err?.error?.status ?? '';
      // UNREGISTERED: app uninstalled / token rotated. INVALID_ARGUMENT here means a malformed token.
      if (res.status === 404 || code === 'UNREGISTERED' || code === 'INVALID_ARGUMENT') return 'INVALID_TOKEN';
      return 'FAILED';
    } catch {
      return 'FAILED';
    }
  }
}
