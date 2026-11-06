import { Injectable, Logger } from '@nestjs/common';
import { FcmClient, FcmMessage, FcmResult } from './fcm.client';

/**
 * Push channel. A push is only a HINT: delivery is never treated as execution (the device pulls commands
 * and acknowledges them itself).
 *
 * Real delivery needs a Firebase project. Set FCM_SERVICE_ACCOUNT_JSON (raw JSON or base64) and it switches on;
 * without it every send reports "not handed to a provider", so commands stay PENDING until the device polls.
 */
@Injectable()
export class PushService {
  private readonly log = new Logger('Push');
  private fcm: FcmClient | null = FcmClient.fromEnv(process.env.FCM_SERVICE_ACCOUNT_JSON);

  constructor() {
    if (!this.fcm) this.log.warn('FCM_SERVICE_ACCOUNT_JSON not set: push disabled, devices rely on polling');
  }

  get configured() { return this.fcm !== null; }

  /** Replace the provider (tests). */
  useClient(c: FcmClient | null) { this.fcm = c; }

  async deliver(token: string, msg: FcmMessage): Promise<FcmResult> {
    if (!this.fcm) { this.log.debug(`push skipped (no provider) token=${token.slice(0, 6)}…`); return 'FAILED'; }
    return this.fcm.send(token, msg);
  }

  /** Silent data message to a child device. @returns true only if the provider accepted it. */
  async send(fcmToken: string, data: Record<string, string>): Promise<boolean> {
    return (await this.deliver(fcmToken, { data })) === 'ACCEPTED';
  }

  /** Visible notification to a parent device. */
  notify(token: string, title: string, body: string, data: Record<string, string> = {}): Promise<FcmResult> {
    return this.deliver(token, { notification: { title, body }, data });
  }
}
