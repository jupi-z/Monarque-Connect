import { createHash, createPrivateKey, createPublicKey, sign as createSignature, verify as verifySignature } from 'node:crypto';
import { BadGatewayException, ConflictException, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { BillingPaymentIntent, BillingPaymentProviderPort, VerifiedBillingProviderEvent } from './billing-provider.port.js';

const PAWAPAY_SANDBOX_ORIGIN = 'https://api.sandbox.pawapay.io';
const REQUEST_TIMEOUT_MS = 10_000;
const KEY_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const KEY_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

type JsonObject = Record<string, unknown>;

export type PawaPayFinalEvent = {
  providerEventId: string;
  providerPaymentId: string;
  status: 'SUCCEEDED' | 'FAILED';
  amountMinor: bigint;
  currency: string;
};

export type PawaPayCallbackHeaders = Record<string, string | undefined>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decimalToMinor(value: unknown, currency: string): bigint {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,17})(\.[0-9]{1,2})?$/.test(value)) {
    throw new ConflictException('PawaPay amount is invalid');
  }
  if (!['USD', 'CDF', 'CAD', 'EUR'].includes(currency)) throw new ConflictException('PawaPay currency is not supported by billing');
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
}

function minorToDecimal(value: bigint, currency: string): string {
  if (value <= 0n || !['USD', 'CDF', 'CAD', 'EUR'].includes(currency)) throw new ConflictException('Billing amount or currency is not supported by PawaPay');
  const whole = value / 100n;
  const fraction = String(value % 100n).padStart(2, '0');
  return `${whole}.${fraction}`;
}

function getSignatureParameter(input: string, name: 'alg' | 'keyid' | 'created' | 'expires'): string | undefined {
  const pattern = name === 'keyid' || name === 'alg'
    ? new RegExp(`(?:^|;)${name}="([^"]+)"`)
    : new RegExp(`(?:^|;)${name}=([0-9]+)`);
  return pattern.exec(input)?.[1];
}

/** Verify PawaPay's RFC 9421 callback against the exact URL registered in PawaPay. */
export function verifyPawaPayCallbackSignature(input: {
  callbackUrl: string;
  headers: PawaPayCallbackHeaders;
  rawBody: Buffer;
  publicKeys: ReadonlyMap<string, string>;
  nowMs?: number;
}): boolean {
  try {
    const url = new URL(input.callbackUrl);
    if (url.protocol !== 'https:' || url.search || url.hash) return false;
    const headers = Object.fromEntries(Object.entries(input.headers).map(([key, value]) => [key.toLowerCase(), value]));
    const digestHeader = headers['content-digest'];
    const signatureInput = headers['signature-input'];
    const signatureHeader = headers.signature;
    const signatureDate = headers['signature-date'];
    const contentType = headers['content-type'];
    if (!digestHeader || !signatureInput || !signatureHeader || !signatureDate || !contentType) return false;

    const digest = /^(sha-256|sha-512)=:([A-Za-z0-9+/]+={0,2}):$/.exec(digestHeader);
    if (!digest) return false;
    const actualDigest = createHash(digest[1] === 'sha-256' ? 'sha256' : 'sha512').update(input.rawBody).digest();
    const suppliedDigest = Buffer.from(digest[2] ?? '', 'base64');
    if (suppliedDigest.length !== actualDigest.length || !actualDigest.equals(suppliedDigest)) return false;

    const inputMatch = /^sig-pp=(\((?:"[^"]+"\s*)+\)(?:;[^,]+)*)$/.exec(signatureInput);
    const signatureMatch = /^sig-pp=:([A-Za-z0-9+/]+={0,2}):$/.exec(signatureHeader);
    if (!inputMatch || !signatureMatch) return false;
    const parameters = inputMatch[1] ?? '';
    const componentText = /^\((.*)\)/.exec(parameters)?.[1] ?? '';
    const components = [...componentText.matchAll(/"([^"]+)"/g)].map((match) => match[1] ?? '');
    const required = ['@method', '@authority', '@path', 'content-digest', 'signature-date', 'content-type'];
    if (required.some((component) => !components.includes(component)) || new Set(components).size !== components.length) return false;
    if (components.some((component) => !required.includes(component))) return false;
    if (getSignatureParameter(parameters, 'alg') !== 'ecdsa-p256-sha256') return false;
    const keyId = getSignatureParameter(parameters, 'keyid');
    const created = Number(getSignatureParameter(parameters, 'created'));
    const expires = Number(getSignatureParameter(parameters, 'expires'));
    const nowSeconds = Math.floor((input.nowMs ?? Date.now()) / 1000);
    const signatureTimestamp = Date.parse(signatureDate);
    if (!keyId || !Number.isSafeInteger(created) || !Number.isSafeInteger(expires) || created > nowSeconds + 60 || created < nowSeconds - 60 || expires <= nowSeconds || expires - created > 60 || !Number.isFinite(signatureTimestamp) || Math.abs(signatureTimestamp - (created * 1000)) > 60_000) return false;

    const publicKey = input.publicKeys.get(keyId);
    if (!publicKey) return false;
    const baseLines = components.map((component) => {
      const value = component === '@method' ? 'POST'
        : component === '@authority' ? url.host
          : component === '@path' ? url.pathname
            : headers[component];
      if (!value) throw new Error('Missing signed component');
      return `"${component}": ${value}`;
    });
    baseLines.push(`"@signature-params": ${parameters}`);
    return verifySignature('sha256', Buffer.from(baseLines.join('\n'), 'utf8'), { key: createPublicKey(publicKey), dsaEncoding: 'der' }, Buffer.from(signatureMatch[1] ?? '', 'base64'));
  } catch {
    return false;
  }
}

@Injectable()
export class PawaPaySandboxProvider implements BillingPaymentProviderPort {
  private publicKeys = new Map<string, string>();
  private publicKeysFetchedAt = 0;
  private publicKeysTriedAt = 0;
  private activeConfiguration: JsonObject | undefined;
  private activeConfigurationFetchedAt = 0;

  readonly name = 'PAWAPAY_SANDBOX';

  isConfigured(): boolean {
    return this.isSandboxEnabled() && Boolean(process.env.PAWAPAY_API_TOKEN?.trim()) && Boolean(process.env.PAWAPAY_IDEMPOTENCY_HMAC_SECRET?.trim() && process.env.PAWAPAY_IDEMPOTENCY_HMAC_SECRET.trim().length >= 32) && this.validCallbackUrl(process.env.PAWAPAY_CALLBACK_URL?.trim() ?? '');
  }

  async initiateDeposit(input: { paymentAttemptId: string; amountMinor: bigint; currency: string; phoneNumber: string; networkProvider: string }): Promise<'ACCEPTED' | 'DUPLICATE_IGNORED' | 'REJECTED'> {
    this.assertSandboxEnabled();
    if (!/^243[0-9]{9}$/.test(input.phoneNumber)) throw new ConflictException('PawaPay currently requires a DRC mobile number in international format');
    const signedRequestRequired = await this.assertProviderSupports(input.networkProvider, input.currency, input.amountMinor);
    const response = await this.request('/v2/deposits', {
      method: 'POST',
      body: JSON.stringify({
        depositId: input.paymentAttemptId,
        payer: { type: 'MMO', accountDetails: { phoneNumber: input.phoneNumber, provider: input.networkProvider } },
        amount: minorToDecimal(input.amountMinor, input.currency),
        currency: input.currency,
        clientReferenceId: input.paymentAttemptId,
        customerMessage: 'Connect subscription',
      }),
    }, signedRequestRequired);
    if (!isObject(response) || response.depositId !== input.paymentAttemptId || !['ACCEPTED', 'DUPLICATE_IGNORED', 'REJECTED'].includes(String(response.status))) {
      throw new BadGatewayException('PawaPay returned an invalid deposit response');
    }
    return response.status as 'ACCEPTED' | 'DUPLICATE_IGNORED' | 'REJECTED';
  }

  async createPaymentIntent(input: { paymentAttemptId: string; amountMinor: bigint; currency: string; details: Readonly<Record<string, string>> }): Promise<BillingPaymentIntent> {
    const phoneNumber = input.details.phoneNumber;
    const networkProvider = input.details.networkProvider;
    if (!phoneNumber || !networkProvider) throw new ConflictException('PawaPay payer details are incomplete');
    const result = await this.initiateDeposit({ ...input, phoneNumber, networkProvider });
    return { providerPaymentId: input.paymentAttemptId, status: result === 'REJECTED' ? 'FAILED' : 'PROCESSING' };
  }

  async verifyFinalCallback(input: { callbackUrl: string; rawBody: Buffer; headers: PawaPayCallbackHeaders }): Promise<PawaPayFinalEvent | null> {
    this.assertSandboxEnabled();
    if (!this.validCallbackUrl(input.callbackUrl)) throw new ServiceUnavailableException('PawaPay callback URL is not configured correctly');
    const keyId = getSignatureParameter(input.headers['signature-input'] ?? '', 'keyid');
    const keys = await this.getPublicKeys(keyId);
    if (!verifyPawaPayCallbackSignature({ ...input, publicKeys: keys })) throw new UnauthorizedException('PawaPay callback signature is invalid');
    const callback = this.parseCallback(input.rawBody);
    if (callback.status === 'PROCESSING') return null;
    if (callback.status !== 'COMPLETED' && callback.status !== 'FAILED') throw new ConflictException('PawaPay callback status is unsupported');

    const result = await this.request(`/v2/deposits/${encodeURIComponent(callback.depositId)}`, { method: 'GET' });
    if (!isObject(result) || result.status !== 'FOUND' || !isObject(result.data)) throw new ConflictException('PawaPay deposit could not be confirmed');
    const data = result.data;
    if (data.depositId !== callback.depositId || data.clientReferenceId !== callback.depositId || data.status !== callback.status || data.country !== 'COD' || data.currency !== callback.currency || typeof data.amount !== 'string' || decimalToMinor(data.amount, callback.currency) !== decimalToMinor(callback.amount, callback.currency)) {
      throw new ConflictException('PawaPay callback does not match the confirmed deposit');
    }
    return {
      providerEventId: `${callback.depositId}:${callback.status}`,
      providerPaymentId: callback.depositId,
      status: callback.status === 'COMPLETED' ? 'SUCCEEDED' : 'FAILED',
      amountMinor: decimalToMinor(callback.amount, callback.currency),
      currency: callback.currency,
    };
  }

  async verifyWebhook(input: { callbackUrl: string; rawBody: Buffer; headers: Readonly<Record<string, string | undefined>> }): Promise<VerifiedBillingProviderEvent | null> {
    const event = await this.verifyFinalCallback({ ...input, headers: input.headers });
    return event ? { ...event, eventType: 'payment' } : null;
  }

  private parseCallback(rawBody: Buffer): { depositId: string; status: string; amount: string; currency: string } {
    let value: unknown;
    try { value = JSON.parse(rawBody.toString('utf8')) as unknown; } catch { throw new BadGatewayException('PawaPay callback JSON is invalid'); }
    if (!isObject(value) || typeof value.depositId !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.depositId) || typeof value.status !== 'string' || typeof value.amount !== 'string' || typeof value.currency !== 'string') {
      throw new BadGatewayException('PawaPay callback payload is invalid');
    }
    return { depositId: value.depositId, status: value.status, amount: value.amount, currency: value.currency };
  }

  private async assertProviderSupports(providerCode: string, currency: string, amountMinor: bigint): Promise<boolean> {
    if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(providerCode) || currency !== 'USD') throw new ConflictException('The selected PawaPay rail is incompatible with the Connect billing quote');
    const configuration = await this.getActiveConfiguration();
    if (!isObject(configuration.signatureConfiguration) || typeof configuration.signatureConfiguration.signedRequestsOnly !== 'boolean') throw new BadGatewayException('PawaPay signature configuration is invalid');
    if (configuration.signatureConfiguration.signedCallbacks !== true) throw new ConflictException('PawaPay signed callbacks must be enabled before subscription payments');
    const signedRequestRequired = configuration.signatureConfiguration.signedRequestsOnly;
    if (signedRequestRequired && (!process.env.PAWAPAY_REQUEST_SIGNING_KEY_PEM?.trim() || !process.env.PAWAPAY_REQUEST_SIGNING_KEY_ID?.trim())) {
      throw new ConflictException('PawaPay requires signed requests; configure the sandbox signing private key and key ID');
    }
    const countries = configuration.countries;
    if (!Array.isArray(countries)) throw new BadGatewayException('PawaPay active configuration is invalid');
    const country = countries.find((entry): entry is JsonObject => isObject(entry) && entry.country === 'COD');
    const providers = country?.providers;
    if (!Array.isArray(providers)) throw new ConflictException('PawaPay DRC deposits are not configured');
    const provider = providers.find((entry): entry is JsonObject => isObject(entry) && entry.provider === providerCode);
    const currencies = provider?.currencies;
    if (!Array.isArray(currencies)) throw new ConflictException('PawaPay provider is not configured for the DRC');
    const currencyConfig = currencies.find((entry): entry is JsonObject => isObject(entry) && entry.currency === currency);
    const operationTypes = currencyConfig?.operationTypes;
    if (!Array.isArray(operationTypes)) throw new ConflictException('PawaPay billing currency is unavailable for this provider');
    let deposit: JsonObject | undefined;
    for (const operation of operationTypes) {
      if (!isObject(operation)) continue;
      if (isObject(operation.DEPOSIT)) deposit = operation.DEPOSIT;
      if (operation.operationType === 'DEPOSIT') deposit = operation;
    }
    if (!deposit || deposit.status !== 'OPERATIONAL') throw new ConflictException('PawaPay deposit rail is not operational');
    if (deposit.callbackUrl !== process.env.PAWAPAY_CALLBACK_URL?.trim()) throw new ConflictException('PawaPay account callback URL does not match the configured signed callback endpoint');
    const decimalsValue = deposit.decimalsInAmount;
    const maxDecimals = decimalsValue === 'NONE' ? 0 : ({ ONE: 1, TWO: 2, THREE: 3 } as Record<string, number>)[String(decimalsValue)] ?? Number(decimalsValue);
    if (!Number.isInteger(maxDecimals) || maxDecimals < 0 || maxDecimals > 2) throw new BadGatewayException('PawaPay amount precision configuration is invalid');
    if (maxDecimals === 0 && amountMinor % 100n !== 0n) throw new ConflictException('PawaPay rail does not accept fractional USD amounts');
    const amountMilli = amountMinor * 10n;
    const minimum = decimalToThousandths(deposit.minTransactionLimit);
    const maximum = decimalToThousandths(deposit.maxTransactionLimit);
    if (minimum === null || maximum === null || amountMilli < minimum || amountMilli > maximum) throw new ConflictException('Connect billing amount is outside PawaPay transaction limits');
    return signedRequestRequired;
  }

  private async getActiveConfiguration(): Promise<JsonObject> {
    if (this.activeConfiguration && Date.now() - this.activeConfigurationFetchedAt < 60_000) return this.activeConfiguration;
    const configuration = await this.request('/v2/active-conf', { method: 'GET' });
    if (!isObject(configuration)) throw new BadGatewayException('PawaPay active configuration is invalid');
    this.activeConfiguration = configuration;
    this.activeConfigurationFetchedAt = Date.now();
    return configuration;
  }

  private async getPublicKeys(requiredKeyId?: string): Promise<Map<string, string>> {
    const stale = Date.now() - this.publicKeysFetchedAt > KEY_MAX_AGE_MS;
    const unknown = requiredKeyId !== undefined && !this.publicKeys.has(requiredKeyId);
    if (stale || unknown) {
      if (Date.now() - this.publicKeysTriedAt > KEY_REFRESH_INTERVAL_MS || this.publicKeysFetchedAt === 0) {
        this.publicKeysTriedAt = Date.now();
        const result = await this.request('/v2/public-key/http', { method: 'GET' });
        if (!Array.isArray(result)) throw new BadGatewayException('PawaPay public keys response is invalid');
        const keys = new Map<string, string>();
        for (const entry of result) if (isObject(entry) && typeof entry.id === 'string' && typeof entry.key === 'string') keys.set(entry.id, entry.key);
        if (!keys.size) throw new BadGatewayException('PawaPay returned no callback verification keys');
        this.publicKeys = keys;
        this.publicKeysFetchedAt = Date.now();
      }
    }
    return this.publicKeys;
  }

  private async request(path: string, init: RequestInit, signRequest = false): Promise<unknown> {
    const token = process.env.PAWAPAY_API_TOKEN?.trim();
    if (!token) throw new ServiceUnavailableException('PawaPay sandbox credentials are not configured');
    const url = new URL(path, PAWAPAY_SANDBOX_ORIGIN);
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers as Record<string, string> | undefined) };
    if (signRequest) Object.assign(headers, this.signDepositRequest(url, typeof init.body === 'string' ? Buffer.from(init.body, 'utf8') : Buffer.alloc(0)));
    let response: Response;
    try {
      response = await fetch(url, {
        ...init,
        headers,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        redirect: 'error',
      });
    } catch {
      throw new BadGatewayException('PawaPay sandbox is temporarily unreachable');
    }
    let body: unknown;
    try { body = await response.json() as unknown; } catch { throw new BadGatewayException('PawaPay returned an invalid response'); }
    if (!response.ok) throw new BadGatewayException(`PawaPay sandbox returned HTTP ${response.status}`);
    return body;
  }

  private signDepositRequest(url: URL, body: Buffer): Record<string, string> {
    const privateKeyPem = process.env.PAWAPAY_REQUEST_SIGNING_KEY_PEM?.trim();
    const keyId = process.env.PAWAPAY_REQUEST_SIGNING_KEY_ID?.trim();
    if (!privateKeyPem || !keyId || !/^[A-Za-z0-9._:-]{1,128}$/.test(keyId)) throw new ConflictException('PawaPay sandbox request-signing credentials are incomplete');
    let privateKey: ReturnType<typeof createPrivateKey>;
    try { privateKey = createPrivateKey(privateKeyPem); } catch { throw new ConflictException('PawaPay sandbox request-signing private key is invalid'); }
    if (privateKey.asymmetricKeyType !== 'ec' || privateKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw new ConflictException('PawaPay request-signing key must be an ECDSA P-256 private key');
    const signatureDate = new Date().toISOString();
    const created = Math.floor(Date.now() / 1000);
    const contentDigest = `sha-512=:${createHash('sha512').update(body).digest('base64')}:`;
    const parameters = `("@method" "@authority" "@path" "signature-date" "content-digest" "content-type");alg="ecdsa-p256-sha256";keyid="${keyId}";created=${created};expires=${created + 60}`;
    const base = [
      '"@method": POST',
      `"@authority": ${url.host}`,
      `"@path": ${url.pathname}`,
      `"signature-date": ${signatureDate}`,
      `"content-digest": ${contentDigest}`,
      '"content-type": application/json',
      `"@signature-params": ${parameters}`,
    ].join('\n');
    const signature = createSignature('sha256', Buffer.from(base, 'utf8'), { key: privateKey, dsaEncoding: 'der' }).toString('base64');
    return {
      'content-digest': contentDigest,
      'signature-date': signatureDate,
      'signature-input': `sig-pp=${parameters}`,
      signature: `sig-pp=:${signature}:`,
    };
  }

  private isSandboxEnabled(): boolean {
    const env = process.env.NODE_ENV ?? 'development';
    return ['development', 'test'].includes(env) && process.env.FAIRSCALE_BILLING_PROVIDER === 'PAWAPAY_SANDBOX';
  }

  private assertSandboxEnabled(): void {
    if (!this.isSandboxEnabled()) throw new ServiceUnavailableException('PawaPay sandbox provider is disabled in this environment');
    if (!process.env.PAWAPAY_API_TOKEN?.trim()) throw new ServiceUnavailableException('PawaPay sandbox credentials are not configured');
  }

  private validCallbackUrl(value: string): boolean {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.search && !url.hash && url.pathname === '/api/v1/billing/providers/PAWAPAY_SANDBOX/webhook';
    } catch { return false; }
  }
}

function decimalToThousandths(value: unknown): bigint | null {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,17})(\.[0-9]{1,3})?$/.test(value)) return null;
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 1000n + BigInt(fraction.padEnd(3, '0'));
}
