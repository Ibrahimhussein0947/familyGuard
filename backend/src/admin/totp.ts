/** Time-based one-time codes (RFC 6238: SHA-1, 6 digits, 30 s), plus encryption of the stored secret. */
import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const STEP_SECONDS = 30;

export function base32Encode(buf: Buffer): string {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(text: string): Buffer {
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of text) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error('not base32');
    value = ((value << 5) | i) & 0xfff; bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));

export function totpCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export const currentStep = (now = Date.now()) => Math.floor(now / 1000 / STEP_SECONDS);

/** The time step the code belongs to (one step of clock drift allowed either way), or null. */
export function matchTotp(secret: string, code: string, now = Date.now()): number | null {
  const given = Buffer.from(code);
  for (const drift of [0, -1, 1]) {
    const step = currentStep(now) + drift;
    const want = Buffer.from(totpCode(secret, step));
    if (given.length === want.length && timingSafeEqual(given, want)) return step;
  }
  return null;
}

// Encrypted with a key derived from JWT_SECRET: a copy of the database alone does not give anyone the codes.
// Changing JWT_SECRET means running the create-admin script again for each staff account.
const key = (master: string) => Buffer.from(hkdfSync('sha256', master, 'familyguard', 'admin-totp', 32));

export function sealSecret(secret: string, master: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key(master), iv);
  const body = Buffer.concat([c.update(secret, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}

export function openSecret(sealed: string, master: string): string | null {
  try {
    const raw = Buffer.from(sealed, 'base64');
    const d = createDecipheriv('aes-256-gcm', key(master), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
