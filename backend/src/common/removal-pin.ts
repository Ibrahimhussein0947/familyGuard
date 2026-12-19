import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * The removal password a guardian sets. It is only ever stored as a salted, deliberately slow PBKDF2 hash.
 * The child's phone gets the salt, the hash and the iteration count (never the password) so it can check a typed
 * password offline. A short numeric password can still be guessed offline by someone who extracts the hash, so the
 * strongest setup is a managed phone, where the child cannot read the app's private storage.
 */
export const PIN_ITERATIONS = 310_000;
const KEY_LEN = 32;
export const PIN_PATTERN = /^\d{6,8}$/;

export interface PinHash { salt: string; hash: string; iterations: number }

export function hashPin(pin: string, iterations = PIN_ITERATIONS): PinHash {
  const salt = randomBytes(16);
  return { salt: salt.toString('base64'), hash: pbkdf2Sync(pin, salt, iterations, KEY_LEN, 'sha256').toString('base64'), iterations };
}

export function verifyPin(pin: string, h: PinHash): boolean {
  const expected = Buffer.from(h.hash, 'base64');
  const actual = pbkdf2Sync(pin, Buffer.from(h.salt, 'base64'), h.iterations, KEY_LEN, 'sha256');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Passwords everyone tries first. Refused so a guardian does not pick one by accident. */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true; // 111111
  const asc = '01234567890123456789', desc = '98765432109876543210';
  return asc.includes(pin) || desc.includes(pin) || ['123123', '121212', '112233', '000000'].includes(pin);
}
