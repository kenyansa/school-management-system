import type { PaymentReason } from '@school/shared';
import { z } from 'zod';
import { config } from '../lib/config.ts';

const {
  DARAJA_BASE_URL: baseUrl,
  DARAJA_CONSUMER_KEY: key,
  DARAJA_CONSUMER_SECRET: secret,
  DARAJA_SHORTCODE: shortcode,
  DARAJA_PASSKEY: passkey,
  DARAJA_TILL: till,
} = config;

export const darajaEnabled = Boolean(key && secret && shortcode && passkey);

// ".invalid" never resolves, so without a public address results are sent nowhere
// and payments settle through status queries alone.
const callbackBase = config.PUBLIC_API_URL ?? 'https://callback.invalid';

async function call(path: string, init: RequestInit): Promise<{ ok: boolean; body: unknown }> {
  const res = await fetch(`${baseUrl}${path}`, { ...init, signal: AbortSignal.timeout(20_000) });
  return { ok: res.ok, body: await res.json().catch(() => null) };
}

let token: { value: string; expiresAt: number } | undefined;

async function accessToken() {
  if (token && token.expiresAt > Date.now()) return token.value;
  const { ok, body } = await call('/oauth/v1/generate?grant_type=client_credentials', {
    headers: { Authorization: `Basic ${Buffer.from(`${key}:${secret}`).toString('base64')}` },
  });
  if (!ok) throw new Error('M-Pesa refused the consumer key and secret');
  const data = z.object({ access_token: z.string(), expires_in: z.coerce.number() }).parse(body);
  token = { value: data.access_token, expiresAt: Date.now() + (data.expires_in - 60) * 1000 };
  return token.value;
}

async function post(path: string, payload: object) {
  // Daraja expects Nairobi time (UTC+3, no daylight saving) as YYYYMMDDHHmmss.
  const timestamp = new Date(Date.now() + 3 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\D/g, '')
    .slice(0, 14);
  return call(path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: Buffer.from(`${shortcode}${passkey}${timestamp}`).toString('base64'),
      Timestamp: timestamp,
      ...payload,
    }),
  });
}

/** Sends the PIN prompt to a phone and returns the CheckoutRequestID. */
export async function sendPrompt(input: {
  phone: string;
  amount: number;
  /** Shown to the payer: the admission number. */
  reference: string;
  callbackToken: string;
}): Promise<string> {
  const { body } = await post('/mpesa/stkpush/v1/processrequest', {
    TransactionType: till ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline',
    Amount: input.amount,
    PartyA: input.phone,
    PartyB: till ?? shortcode,
    PhoneNumber: input.phone,
    CallBackURL: new URL(`/api/v1/mpesa/callback/${input.callbackToken}`, callbackBase).href,
    // M-Pesa accepts at most 12 characters here and 13 in the description.
    AccountReference: input.reference.slice(0, 12),
    TransactionDesc: 'School items',
  });
  const accepted = z
    .object({ ResponseCode: z.literal('0'), CheckoutRequestID: z.string() })
    .safeParse(body);
  if (accepted.success) return accepted.data.CheckoutRequestID;
  const error = z.object({ errorCode: z.string(), errorMessage: z.string() }).safeParse(body).data;
  const why = error ? `${error.errorCode} ${error.errorMessage}` : 'no reason given';
  throw new Error(`M-Pesa refused the payment prompt: ${why}`);
}

export type PromptResult =
  | { status: 'pending' }
  | { status: 'paid' }
  | { status: 'failed'; reason: PaymentReason };

const failures: Record<string, PaymentReason> = {
  '1': 'insufficient_funds',
  '1019': 'no_response',
  '1032': 'cancelled',
  '1037': 'no_response',
  '2001': 'wrong_pin',
};

/** Asks M-Pesa what became of a prompt. This answer, not the callback, decides a payment. */
export async function queryPrompt(checkoutRequestId: string): Promise<PromptResult> {
  const { body } = await post('/mpesa/stkpushquery/v1/query', {
    CheckoutRequestID: checkoutRequestId,
  });
  // While a prompt is open, Daraja answers with an error or with result 4999.
  const result = z
    .object({ ResponseCode: z.literal('0'), ResultCode: z.coerce.string().min(1) })
    .safeParse(body);
  if (!result.success || result.data.ResultCode === '4999') return { status: 'pending' };
  if (result.data.ResultCode === '0') return { status: 'paid' };
  return { status: 'failed', reason: failures[result.data.ResultCode] ?? 'declined' };
}
