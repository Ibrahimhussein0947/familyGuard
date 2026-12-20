import { Injectable, Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';

const VERSION = 1;

/**
 * Photos and videos are stored encrypted (AES-256-GCM), so a copy of the database alone shows nothing. The key comes from MEDIA_ENCRYPTION_KEY
 * (base64, 32 bytes) when set; otherwise it is derived from COMMAND_SIGNING_PRIVATE_KEY, which every production server already has. With
 * neither (development) a random key is used and files cannot be read after a restart. The file id is bound into the ciphertext, so a
 * stored blob cannot be swapped under another id. In transit, files travel over HTTPS only.
 */
@Injectable()
export class MediaCrypto {
  private readonly log = new Logger('MediaCrypto');
  private readonly key: Buffer;

  constructor() {
    const explicit = process.env.MEDIA_ENCRYPTION_KEY;
    const signing = process.env.COMMAND_SIGNING_PRIVATE_KEY;
    if (explicit) {
      this.key = Buffer.from(explicit, 'base64');
      if (this.key.length !== 32) throw new Error('MEDIA_ENCRYPTION_KEY must be 32 bytes, base64 encoded');
    } else if (signing) {
      this.key = Buffer.from(hkdfSync('sha256', createHash('sha256').update(signing).digest(), Buffer.alloc(0), 'familyguard-media-v1', 32));
    } else {
      this.key = randomBytes(32);
      this.log.warn('No MEDIA_ENCRYPTION_KEY or signing key: using a temporary key (dev/test only). Stored media is unreadable after a restart.');
    }
  }

  /** version(1) | iv(12) | tag(16) | ciphertext */
  seal(plain: Buffer, id: string): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv);
    c.setAAD(Buffer.from(id));
    const body = Buffer.concat([c.update(plain), c.final()]);
    return Buffer.concat([Buffer.from([VERSION]), iv, c.getAuthTag(), body]);
  }

  open(blob: Uint8Array, id: string): Buffer {
    const b = Buffer.from(blob);
    if (b.length < 29 || b[0] !== VERSION) throw new Error('unreadable media');
    const d = createDecipheriv('aes-256-gcm', this.key, b.subarray(1, 13));
    d.setAAD(Buffer.from(id));
    d.setAuthTag(b.subarray(13, 29));
    return Buffer.concat([d.update(b.subarray(29)), d.final()]);
  }
}
