import { Injectable, Logger } from '@nestjs/common';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, KeyObject, randomBytes, sign } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';

/** Hashing, token generation and Ed25519 command signing. */
@Injectable()
export class CryptoService {
  private readonly log = new Logger('Crypto');
  private readonly privateKey: KeyObject;
  readonly publicKeyPem: string;

  constructor() {
    const b64 = process.env.COMMAND_SIGNING_PRIVATE_KEY;
    if (b64) {
      this.privateKey = createPrivateKey(Buffer.from(b64, 'base64').toString('utf8'));
    } else {
      if (process.env.NODE_ENV === 'production') throw new Error('COMMAND_SIGNING_PRIVATE_KEY is required in production');
      this.privateKey = generateKeyPairSync('ed25519').privateKey;
      this.log.warn('Using an ephemeral command-signing key (dev/test only). Paired devices must re-pair after a restart.');
    }
    this.publicKeyPem = createPublicKey(this.privateKey).export({ type: 'spki', format: 'pem' }).toString();
  }

  sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }

  /** Opaque random token (URL-safe). */
  token(bytes = 32): string {
    return randomBytes(bytes).toString('base64url');
  }

  hashPassword(password: string): Promise<string> {
    return hash(password, { algorithm: 2 /* Argon2id */ });
  }

  verifyPassword(hashed: string, password: string): Promise<boolean> {
    return verify(hashed, password).catch(() => false);
  }

  /** Deterministic JSON (sorted keys) so device and server sign/verify the same bytes. */
  canonical(value: unknown): string {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) return `[${value.map((v) => this.canonical(v)).join(',')}]`;
    const o = value as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort()
      .map((k) => `${JSON.stringify(k)}:${this.canonical(o[k])}`).join(',')}}`;
  }

  signJson(value: unknown): string {
    return sign(null, Buffer.from(this.canonical(value)), this.privateKey).toString('base64');
  }
}
