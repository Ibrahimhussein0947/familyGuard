import { BadGatewayException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { constants, createPrivateKey, randomBytes, sign } from 'node:crypto';

/**
 * Telebirr web checkout. Ethio Telecom's guide is behind a developer login, so these paths and the signing rule follow the
 * community library MelakuDemeke/telebirr-js. They have NOT been run against Telebirr: try them on the testbed first.
 */
const NEEDED = [
  'TELEBIRR_BASE_URL', 'TELEBIRR_WEB_URL', 'TELEBIRR_FABRIC_APP_ID', 'TELEBIRR_APP_SECRET', 'TELEBIRR_MERCHANT_APP_ID',
  'TELEBIRR_MERCHANT_CODE', 'TELEBIRR_PRIVATE_KEY', 'TELEBIRR_NOTIFY_URL',
] as const;
const env = (name: string) => process.env[name] ?? '';

type Fields = Record<string, string>;

/** Every field (biz_content flattened), sorted, joined as k=v with no encoding. */
export function canonical(fields: Record<string, unknown>): string {
  const { biz_content, ...top } = fields;
  const all: Record<string, unknown> = { ...top, ...(biz_content as object | undefined) };
  return Object.keys(all).filter((k) => k !== 'sign' && k !== 'sign_type').sort().map((k) => `${k}=${all[k]}`).join('&');
}

const signText = (text: string) => {
  const raw = env('TELEBIRR_PRIVATE_KEY');
  const key = raw.includes('BEGIN') ? createPrivateKey(raw.replace(/\\n/g, '\n')) : createPrivateKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'pkcs8' });
  return sign('sha256', Buffer.from(text, 'utf8'), { key, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }).toString('base64');
};
const stamp = () => ({ timestamp: String(Math.floor(Date.now() / 1000)), nonce_str: randomBytes(16).toString('hex').toUpperCase() });

@Injectable()
export class TelebirrClient {
  private readonly log = new Logger('Telebirr');

  configured() {
    return NEEDED.every((n) => env(n));
  }

  private async post(path: string, body: unknown, token?: string): Promise<any> {
    let status = 0;
    try {
      const res = await fetch(`${env('TELEBIRR_BASE_URL')}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-APP-Key': env('TELEBIRR_FABRIC_APP_ID'), ...(token && { Authorization: token }) },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
      status = res.status;
      if (res.ok) return await res.json();
    } catch (e) {
      this.log.warn(`${path}: ${(e as Error).message}`);
    }
    if (status) this.log.warn(`${path}: HTTP ${status}`);
    throw new BadGatewayException('Telebirr did not answer. Try again.');
  }

  private async call(path: string, method: string, biz: Fields) {
    if (!this.configured()) throw new ServiceUnavailableException('Telebirr payment is not set up');
    const token = (await this.post('/payment/v1/token', { appSecret: env('TELEBIRR_APP_SECRET') }))?.token;
    if (!token) throw new BadGatewayException('Telebirr refused the app key');
    const request = { ...stamp(), method, version: '1.0', biz_content: biz };
    const res = await this.post(path, { ...request, sign: signText(canonical(request)), sign_type: 'SHA256WithRSA' }, token);
    return (res?.biz_content ?? {}) as Fields;
  }

  /** Creates the order and returns the Telebirr page where the parent pays. */
  async checkoutUrl(merchOrderId: string, title: string, amount: string): Promise<string> {
    const returnUrl = env('TELEBIRR_RETURN_URL');
    const biz = await this.call('/payment/v1/merchant/preOrder', 'payment.preorder', {
      notify_url: env('TELEBIRR_NOTIFY_URL'), appid: env('TELEBIRR_MERCHANT_APP_ID'), merch_code: env('TELEBIRR_MERCHANT_CODE'),
      merch_order_id: merchOrderId, trade_type: 'Checkout', title, total_amount: amount, trans_currency: 'ETB', timeout_express: '120m',
      payee_type: '5000', payee_identifier: env('TELEBIRR_MERCHANT_CODE'), payee_identifier_type: '04',
      ...(returnUrl && { redirect_url: returnUrl }),
    });
    if (!biz.prepay_id) throw new BadGatewayException('Telebirr did not accept the order');
    const map: Fields = { appid: env('TELEBIRR_MERCHANT_APP_ID'), merch_code: env('TELEBIRR_MERCHANT_CODE'), ...stamp(), prepay_id: biz.prepay_id };
    const query = ['appid', 'merch_code', 'nonce_str', 'prepay_id', 'timestamp'].map((k) => `${k}=${map[k]}`).join('&');
    return `${env('TELEBIRR_WEB_URL')}${query}&sign=${signText(canonical(map))}&sign_type=SHA256WithRSA&version=1.0&trade_type=Checkout`;
  }

  /** What Telebirr itself says about an order. This, not the callback, decides whether it was paid. */
  async status(merchOrderId: string) {
    const biz = await this.call('/payment/v1/merchant/queryOrder', 'payment.queryorder', {
      appid: env('TELEBIRR_MERCHANT_APP_ID'), merch_code: env('TELEBIRR_MERCHANT_CODE'), merch_order_id: merchOrderId,
    });
    const state = biz.trade_status || biz.order_status;
    return { paid: state === 'PAY_SUCCESS' || state === 'Completed', amount: Number(biz.total_amount), reference: biz.payment_order_id || merchOrderId };
  }
}
