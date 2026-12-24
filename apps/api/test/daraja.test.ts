import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const replies: unknown[] = [];
const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json(replies.shift()));
let daraja: typeof import('../src/modules/daraja.ts');

beforeEach(async () => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('DARAJA_CONSUMER_KEY', 'key');
  vi.stubEnv('DARAJA_CONSUMER_SECRET', 'secret');
  vi.stubEnv('DARAJA_SHORTCODE', '174379');
  vi.stubEnv('DARAJA_PASSKEY', 'pass');
  vi.stubEnv('PUBLIC_API_URL', 'https://school.example');
  vi.resetModules();
  daraja = await import('../src/modules/daraja.ts');
  replies.splice(0, replies.length, { access_token: 't', expires_in: '3599' });
});
afterEach(() => {
  fetchMock.mockClear();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

it('signs the prompt with Nairobi time and reuses the access token', async () => {
  vi.useFakeTimers({ now: new Date('2026-12-31T22:30:00Z'), toFake: ['Date'] });
  const accepted = { ResponseCode: '0', CheckoutRequestID: 'ws_CO_1' };
  replies.push(accepted, accepted);
  const input = { phone: '254712345678', amount: 300, reference: '1001', callbackToken: 'abc' };
  expect(await daraja.sendPrompt(input)).toBe('ws_CO_1');
  await daraja.sendPrompt(input);

  expect(fetchMock).toHaveBeenCalledTimes(3);
  const sent = JSON.parse(fetchMock.mock.calls[1]![1].body as string);
  expect(sent).toMatchObject({
    Timestamp: '20270101013000',
    Password: btoa('174379pass20270101013000'),
    Amount: 300,
    AccountReference: '1001',
    CallBackURL: 'https://school.example/api/v1/mpesa/callback/abc',
  });
});

it('sends money to the Till when one is set', async () => {
  vi.stubEnv('DARAJA_TILL', '5551234');
  vi.resetModules();
  daraja = await import('../src/modules/daraja.ts');
  replies.push({ ResponseCode: '0', CheckoutRequestID: 'ws_CO_1' });
  await daraja.sendPrompt({ phone: '254712345678', amount: 300, reference: '1001', callbackToken: 'abc' });
  expect(JSON.parse(fetchMock.mock.calls[1]![1].body as string)).toMatchObject({
    TransactionType: 'CustomerBuyGoodsOnline',
    BusinessShortCode: '174379',
    PartyB: '5551234',
  });
});

it.each([
  [{ ResponseCode: '0', ResultCode: '0' }, { status: 'paid' }],
  [{ ResponseCode: '0', ResultCode: 1032 }, { status: 'failed', reason: 'cancelled' }],
  [{ ResponseCode: '0', ResultCode: '77' }, { status: 'failed', reason: 'declined' }],
  [{ ResponseCode: '0', ResultCode: '4999' }, { status: 'pending' }],
  [{ errorCode: '500.001.1001', errorMessage: 'being processed' }, { status: 'pending' }],
  [null, { status: 'pending' }],
])('reads status answer %j', async (reply, expected) => {
  replies.push(reply);
  expect(await daraja.queryPrompt('ws_CO_1')).toEqual(expected);
});
