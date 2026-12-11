import { createHash, generateKeyPairSync, sign, verify as verifySignature } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PawaPaySandboxProvider, verifyPawaPayCallbackSignature } from '../../src/billing/pawapay-sandbox.provider.js';

const envSnapshot = { ...process.env };

function requestUrl(input: string | URL | Request): string {
  if (typeof input === 'string') return input;
  return input instanceof URL ? input.href : input.url;
}

function jsonResponse(value: unknown): Promise<Response> {
  return Promise.resolve(Response.json(value));
}

afterEach(() => {
  vi.unstubAllGlobals();
  for (const name of Object.keys(process.env)) if (!(name in envSnapshot)) delete process.env[name];
  Object.assign(process.env, envSnapshot);
});

function signedCallback(rawBody: Buffer, nowSeconds: number) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const signatureDate = new Date(nowSeconds * 1000).toISOString();
  const digest = `sha-512=:${createHash('sha512').update(rawBody).digest('base64')}:`;
  const parameters = '("@method" "@authority" "@path" "signature-date" "content-digest" "content-type");alg="ecdsa-p256-sha256";keyid="HTTP_EC_P256_KEY:1";created=' + nowSeconds + ';expires=' + (nowSeconds + 60);
  const headers = {
    'content-digest': digest,
    'signature-input': `sig-pp=${parameters}`,
    'signature-date': signatureDate,
    'content-type': 'application/json',
  };
  const base = [
    '"@method": POST',
    '"@authority": sandbox-callback.example',
    '"@path": /api/v1/billing/providers/PAWAPAY_SANDBOX/webhook',
    `"signature-date": ${signatureDate}`,
    `"content-digest": ${digest}`,
    '"content-type": application/json',
    `"@signature-params": ${parameters}`,
  ].join('\n');
  const signature = sign('sha256', Buffer.from(base), { key: privateKey, dsaEncoding: 'der' }).toString('base64');
  return { headers: { ...headers, signature: `sig-pp=:${signature}:` }, publicKey: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
}

describe('PawaPay sandbox billing provider', () => {
  it('verifies signed raw callbacks and rejects body tampering or expired signatures', () => {
    const nowSeconds = Math.floor(Date.now() / 1000) - 5;
    const body = Buffer.from('{"depositId":"f4401bd2-1568-4140-bf2d-eb77d2b2b639","status":"COMPLETED"}');
    const signed = signedCallback(body, nowSeconds);
    const keys = new Map([['HTTP_EC_P256_KEY:1', signed.publicKey]]);
    const input = { callbackUrl: 'https://sandbox-callback.example/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook', headers: signed.headers, rawBody: body, publicKeys: keys, nowMs: nowSeconds * 1000 + 1_000 };
    expect(verifyPawaPayCallbackSignature(input)).toBe(true);
    expect(verifyPawaPayCallbackSignature({ ...input, rawBody: Buffer.from(`${body.toString()} `) })).toBe(false);
    expect(verifyPawaPayCallbackSignature({ ...input, nowMs: (nowSeconds + 61) * 1000 })).toBe(false);
    expect(verifyPawaPayCallbackSignature({ ...input, callbackUrl: 'https://attacker.example/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook' })).toBe(false);
  });

  it('confirms a signed final callback against the sandbox status API before returning a billing event', async () => {
    process.env.NODE_ENV = 'test';
    process.env.FAIRSCALE_BILLING_PROVIDER = 'PAWAPAY_SANDBOX';
    process.env.PAWAPAY_API_TOKEN = 'sandbox-token-for-test-only';
    const callbackUrl = 'https://sandbox-callback.example/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook';
    process.env.PAWAPAY_CALLBACK_URL = callbackUrl;
    const depositId = 'f4401bd2-1568-4140-bf2d-eb77d2b2b639';
    const body = Buffer.from(JSON.stringify({ depositId, status: 'COMPLETED', amount: '25.00', currency: 'USD' }));
    const nowSeconds = Math.floor(Date.now() / 1000) - 5;
    const signed = signedCallback(body, nowSeconds);
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn((input: string | URL | Request) => {
      const url = requestUrl(input);
      calls.push(url);
      if (url.endsWith('/v2/public-key/http')) return jsonResponse([{ id: 'HTTP_EC_P256_KEY:1', key: signed.publicKey }]);
      if (url.endsWith(`/v2/deposits/${depositId}`)) return jsonResponse({ status: 'FOUND', data: { depositId, clientReferenceId: depositId, status: 'COMPLETED', amount: '25', currency: 'USD', country: 'COD' } });
      throw new Error('Unexpected test URL');
    }));

    const provider = new PawaPaySandboxProvider();
    await expect(provider.verifyWebhook({ callbackUrl, rawBody: body, headers: signed.headers })).resolves.toEqual({
      providerEventId: `${depositId}:COMPLETED`,
      providerPaymentId: depositId,
      status: 'SUCCEEDED',
      amountMinor: 2_500n,
      currency: 'USD',
      eventType: 'payment',
    });
    expect(calls.map((url) => new URL(url).pathname)).toEqual(['/v2/public-key/http', `/v2/deposits/${depositId}`]);
  });

  it('rejects a signed callback whose amount or status differs from the confirmed sandbox deposit', async () => {
    process.env.NODE_ENV = 'test';
    process.env.FAIRSCALE_BILLING_PROVIDER = 'PAWAPAY_SANDBOX';
    process.env.PAWAPAY_API_TOKEN = 'sandbox-token-for-test-only';
    const callbackUrl = 'https://sandbox-callback.example/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook';
    const depositId = 'f4401bd2-1568-4140-bf2d-eb77d2b2b639';
    const body = Buffer.from(JSON.stringify({ depositId, status: 'COMPLETED', amount: '25.00', currency: 'USD' }));
    const signed = signedCallback(body, Math.floor(Date.now() / 1000) - 5);
    vi.stubGlobal('fetch', vi.fn((input: string | URL | Request) => {
      const url = requestUrl(input);
      if (url.endsWith('/v2/public-key/http')) return jsonResponse([{ id: 'HTTP_EC_P256_KEY:1', key: signed.publicKey }]);
      if (url.endsWith(`/v2/deposits/${depositId}`)) return jsonResponse({ status: 'FOUND', data: { depositId, clientReferenceId: depositId, status: 'COMPLETED', amount: '250.00', currency: 'USD', country: 'COD' } });
      throw new Error('Unexpected test URL');
    }));

    await expect(new PawaPaySandboxProvider().verifyWebhook({ callbackUrl, rawBody: body, headers: signed.headers })).rejects.toThrow('does not match');
  });

  it('creates an idempotent deposit only from operational USD DRC configuration', async () => {
    process.env.NODE_ENV = 'test';
    process.env.FAIRSCALE_BILLING_PROVIDER = 'PAWAPAY_SANDBOX';
    process.env.PAWAPAY_API_TOKEN = 'sandbox-token-for-test-only';
    process.env.PAWAPAY_CALLBACK_URL = 'https://sandbox-callback.example/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook';
    const calls: Array<{ url: string; body: string | undefined }> = [];
    vi.stubGlobal('fetch', vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = requestUrl(input);
      calls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
      if (url.endsWith('/v2/active-conf')) return jsonResponse({ signatureConfiguration: { signedRequestsOnly: false, signedCallbacks: true }, countries: [{ country: 'COD', providers: [{ provider: 'MTN_MOMO_COD', currencies: [{ currency: 'USD', operationTypes: [{ DEPOSIT: { status: 'OPERATIONAL', minTransactionLimit: '1', maxTransactionLimit: '1000', decimalsInAmount: 'TWO', callbackUrl: process.env.PAWAPAY_CALLBACK_URL } }] }] }] }] });
      if (url.endsWith('/v2/deposits')) return jsonResponse({ depositId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639', status: 'ACCEPTED' });
      throw new Error('Unexpected test URL');
    }));
    const provider = new PawaPaySandboxProvider();
    const result = await provider.createPaymentIntent({ paymentAttemptId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639', amountMinor: 2_500n, currency: 'USD', details: { phoneNumber: '243812345678', networkProvider: 'MTN_MOMO_COD' } });
    expect(result).toEqual({ providerPaymentId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639', status: 'PROCESSING' });
    expect(calls.map((call) => new URL(call.url).pathname)).toEqual(['/v2/active-conf', '/v2/deposits']);
    expect(JSON.parse(calls[1]?.body ?? '{}')).toMatchObject({ depositId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639', amount: '25.00', currency: 'USD', clientReferenceId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639' });
    const sentBody = JSON.parse(calls[1]?.body ?? '{}') as { payer: { accountDetails: { phoneNumber: string } } };
    expect(sentBody.payer.accountDetails.phoneNumber).toBe('243812345678');
  });

  it('fails closed when the connected account has no USD deposit rail', async () => {
    process.env.NODE_ENV = 'test';
    process.env.FAIRSCALE_BILLING_PROVIDER = 'PAWAPAY_SANDBOX';
    process.env.PAWAPAY_API_TOKEN = 'sandbox-token-for-test-only';
    vi.stubGlobal('fetch', vi.fn(() => jsonResponse({ signatureConfiguration: { signedRequestsOnly: false, signedCallbacks: true }, countries: [{ country: 'COD', providers: [{ provider: 'MTN_MOMO_COD', currencies: [{ currency: 'CDF', operationTypes: [{ DEPOSIT: { status: 'OPERATIONAL', minTransactionLimit: '1', maxTransactionLimit: '1000', decimalsInAmount: 'NONE', callbackUrl: process.env.PAWAPAY_CALLBACK_URL } }] }] }] }] })));
    const provider = new PawaPaySandboxProvider();
    await expect(provider.createPaymentIntent({ paymentAttemptId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639', amountMinor: 2_500n, currency: 'USD', details: { phoneNumber: '243812345678', networkProvider: 'MTN_MOMO_COD' } })).rejects.toThrow('PawaPay billing currency is unavailable');
  });

  it('signs outgoing deposits when the connected PawaPay account requires signed requests', async () => {
    process.env.NODE_ENV = 'test';
    process.env.FAIRSCALE_BILLING_PROVIDER = 'PAWAPAY_SANDBOX';
    process.env.PAWAPAY_API_TOKEN = 'sandbox-token-for-test-only';
    process.env.PAWAPAY_CALLBACK_URL = 'https://sandbox-callback.example/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook';
    const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    process.env.PAWAPAY_REQUEST_SIGNING_KEY_PEM = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    process.env.PAWAPAY_REQUEST_SIGNING_KEY_ID = 'sandbox-key:1';
    let depositRequest: { url: string; init: RequestInit | undefined } | undefined;
    vi.stubGlobal('fetch', vi.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = requestUrl(input);
      if (url.endsWith('/v2/active-conf')) return jsonResponse({ signatureConfiguration: { signedRequestsOnly: true, signedCallbacks: true }, countries: [{ country: 'COD', providers: [{ provider: 'MTN_MOMO_COD', currencies: [{ currency: 'USD', operationTypes: [{ DEPOSIT: { status: 'OPERATIONAL', minTransactionLimit: '1', maxTransactionLimit: '1000', decimalsInAmount: 'TWO', callbackUrl: process.env.PAWAPAY_CALLBACK_URL } }] }] }] }] });
      if (url.endsWith('/v2/deposits')) {
        depositRequest = { url, init };
        return jsonResponse({ depositId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639', status: 'ACCEPTED' });
      }
      throw new Error('Unexpected test URL');
    }));

    await new PawaPaySandboxProvider().initiateDeposit({ paymentAttemptId: 'f4401bd2-1568-4140-bf2d-eb77d2b2b639', amountMinor: 2_500n, currency: 'USD', phoneNumber: '243812345678', networkProvider: 'MTN_MOMO_COD' });
    const body = Buffer.from(typeof depositRequest?.init?.body === 'string' ? depositRequest.init.body : '');
    const headers = depositRequest?.init?.headers as Record<string, string>;
    const signatureInput = headers['signature-input'] ?? '';
    const parameters = signatureInput.replace(/^sig-pp=/, '');
    const digest = headers['content-digest'] ?? '';
    const signatureDate = headers['signature-date'] ?? '';
    const base = [
      '"@method": POST',
      '"@authority": api.sandbox.pawapay.io',
      '"@path": /v2/deposits',
      `"signature-date": ${signatureDate}`,
      `"content-digest": ${digest}`,
      '"content-type": application/json',
      `"@signature-params": ${parameters}`,
    ].join('\n');
    const signature = /^sig-pp=:([A-Za-z0-9+/]+={0,2}):$/.exec(headers.signature ?? '')?.[1] ?? '';
    expect(digest).toBe(`sha-512=:${createHash('sha512').update(body).digest('base64')}:`);
    expect(signatureInput).toContain('keyid="sandbox-key:1"');
    expect(verifySignature('sha256', Buffer.from(base), { key: publicKey, dsaEncoding: 'der' }, Buffer.from(signature, 'base64'))).toBe(true);
  });
});
