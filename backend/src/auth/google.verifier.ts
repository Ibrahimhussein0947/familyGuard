import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createPublicKey, verify as cryptoVerify } from 'node:crypto';

export interface GoogleIdentity { sub: string; email: string; emailVerified: boolean; name: string | null }
interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
interface Jwks { keys: Jwk[]; maxAgeS: number }

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';

/** The OAuth client ids this server accepts Google ID tokens for (comma separated in GOOGLE_CLIENT_IDS). Empty = Google sign-in is off. */
export function googleClientIds(): string[] {
  return (process.env.GOOGLE_CLIENT_IDS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

/**
 * Checks a Google ID token the app got from "Sign in with Google": the signature against Google's published keys, that it was
 * issued by Google for one of OUR client ids, that it has not expired, and that Google says the email is verified.
 * Nothing is trusted from the client except the token itself.
 */
@Injectable()
export class GoogleVerifier {
  private cache: { jwks: Jwks; at: number } | null = null;

  enabled() { return googleClientIds().length > 0; }

  /** Replaced in tests. */
  fetchJwks: () => Promise<Jwks> = async () => {
    const res = await fetch(JWKS_URL, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(`Google keys answered ${res.status}`);
    const m = /max-age=(\d+)/.exec(res.headers.get('cache-control') ?? '');
    return { keys: ((await res.json()) as { keys: Jwk[] }).keys, maxAgeS: m ? Number(m[1]) : 3600 };
  };

  private async keyFor(kid: string): Promise<Jwk | undefined> {
    const fresh = this.cache && Date.now() - this.cache.at < Math.min(this.cache.jwks.maxAgeS, 6 * 3600) * 1000;
    if (!fresh || !this.cache!.jwks.keys.some((k) => k.kid === kid)) {
      // Refetch on expiry, and when an unknown kid shows up (Google rotates keys), but never more than once a minute.
      if (!this.cache || Date.now() - this.cache.at > 60_000) this.cache = { jwks: await this.fetchJwks(), at: Date.now() };
    }
    return this.cache?.jwks.keys.find((k) => k.kid === kid);
  }

  async verify(idToken: string): Promise<GoogleIdentity> {
    const audiences = googleClientIds();
    if (!audiences.length) throw new ServiceUnavailableException('Google sign-in is not set up on this server.');
    const bad = () => new UnauthorizedException('That Google sign-in could not be checked.');
    // The signature is checked with Node's crypto against Google's RSA key, never with this server's own JWT secret.
    const parts = idToken.split('.');
    if (parts.length !== 3) throw bad();
    let header: { kid?: string; alg?: string }, claims: { sub?: string; email?: string; email_verified?: boolean | string; name?: string; iss?: string; aud?: string | string[]; exp?: number; iat?: number };
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
    } catch { throw bad(); }
    if (header.alg !== 'RS256' || !header.kid || typeof claims !== 'object' || claims === null) throw bad();
    let jwk: Jwk | undefined;
    try { jwk = await this.keyFor(header.kid); } catch { throw new ServiceUnavailableException('Could not reach Google to check your sign-in. Try again in a moment.'); }
    if (!jwk || jwk.kty !== 'RSA') throw bad();
    let signatureOk = false;
    try {
      signatureOk = cryptoVerify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), createPublicKey({ key: jwk as never, format: 'jwk' }), Buffer.from(parts[2], 'base64url'));
    } catch { throw bad(); }
    if (!signatureOk) throw bad();

    const nowS = Date.now() / 1000;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.some((a) => typeof a === 'string' && audiences.includes(a))) throw bad();
    if (!claims.iss || !ISSUERS.includes(claims.iss) || !claims.sub || !claims.email) throw bad();
    if (typeof claims.exp !== 'number' || claims.exp + 30 < nowS) throw bad(); // expired (30 s of clock drift allowed)
    if (typeof claims.iat === 'number' && claims.iat - 300 > nowS) throw bad(); // issued in the future
    const verified = claims.email_verified === true || claims.email_verified === 'true';
    if (!verified) throw new UnauthorizedException('Google has not verified this email address.');
    return { sub: claims.sub, email: claims.email.trim().toLowerCase(), emailVerified: true, name: claims.name?.trim() || null };
  }
}
