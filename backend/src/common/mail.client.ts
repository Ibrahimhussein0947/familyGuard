import { connect } from 'node:tls';
import type { Duplex } from 'node:stream';

export interface Mailer { send(to: string, subject: string, text: string): Promise<boolean> }
export const MAILER = Symbol('MAILER');

const b64 = (v: string) => Buffer.from(v, 'utf8').toString('base64');
const lines = (v: string) => (b64(v).match(/.{1,76}/g) ?? []).join('\r\n');

/**
 * A minimal SMTP client over TLS (port 465), enough to send a plain-text message; no dependency. One connection per message.
 * It never throws: a send either worked or it did not.
 */
export class SmtpMailer implements Mailer {
  constructor(
    private readonly options: { host: string; port: number; user: string; pass: string; from: string },
    private readonly open: (host: string, port: number) => Duplex = (host, port) => connect({ host, port, servername: host }),
  ) {}

  /** Null unless SMTP_HOST, SMTP_USER and SMTP_PASS are all set. */
  static fromEnv(env = process.env): SmtpMailer | null {
    const { SMTP_HOST: host, SMTP_USER: user, SMTP_PASS: pass } = env;
    return host && user && pass ? new SmtpMailer({ host, user, pass, port: Number(env.SMTP_PORT) || 465, from: env.SMTP_FROM || user }) : null;
  }

  async send(to: string, subject: string, text: string): Promise<boolean> {
    // a line break in an address would let it add commands of its own
    if (/[\r\n<>]/.test(to)) return false;
    const { host, port, user, pass, from } = this.options;
    const socket = this.open(host, port);
    let buffer = '';
    let wake: (() => void) | null = null;
    let closed = false;
    socket.on('data', (d) => { buffer += d.toString(); wake?.(); });
    socket.on('error', () => { closed = true; wake?.(); });
    socket.on('close', () => { closed = true; wake?.(); });
    const timer = setTimeout(() => socket.destroy(), 30_000);
    // a reply ends with a line "250 ..." (a space after the code, not a dash)
    const reply = async (expected: string) => {
      for (;;) {
        const end = /(^|\r\n)(\d{3}) [^\r\n]*\r\n/.exec(buffer);
        if (end) { buffer = ''; if (!end[2].startsWith(expected)) throw new Error(`SMTP ${end[2]}`); return; }
        if (closed) throw new Error('SMTP connection lost');
        await new Promise<void>((r) => { wake = r; });
      }
    };
    const say = async (line: string, expected: string) => { socket.write(`${line}\r\n`); await reply(expected); };
    try {
      await reply('2');
      await say('EHLO familyguard', '2');
      await say('AUTH LOGIN', '3');
      await say(b64(user), '3');
      await say(b64(pass), '2');
      await say(`MAIL FROM:<${from}>`, '2');
      await say(`RCPT TO:<${to}>`, '2');
      await say('DATA', '3');
      await say([
        `From: FamilyGuard <${from}>`, `To: <${to}>`, `Subject: =?UTF-8?B?${b64(subject)}?=`, `Date: ${new Date().toUTCString()}`,
        'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', lines(text), '.',
      ].join('\r\n'), '2');
      socket.write('QUIT\r\n');
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
      socket.end();
    }
  }
}
