export interface BillingPaymentIntent {
  readonly providerPaymentId: string;
  readonly status: 'REQUIRES_ACTION' | 'PROCESSING' | 'FAILED';
}

export interface VerifiedBillingProviderEvent {
  readonly providerEventId: string;
  readonly eventType: string;
  readonly providerPaymentId: string;
  readonly status: 'SUCCEEDED' | 'FAILED' | 'REFUNDED' | 'CHARGEBACK';
  readonly amountMinor: bigint;
  readonly currency: string;
}

export interface BillingPaymentProviderPort {
  readonly name: string;
  createPaymentIntent(input: { paymentAttemptId: string; amountMinor: bigint; currency: string; details: Readonly<Record<string, string>> }): Promise<BillingPaymentIntent>;
  verifyWebhook(input: { callbackUrl: string; rawBody: Buffer; headers: Readonly<Record<string, string | undefined>> }): Promise<VerifiedBillingProviderEvent | null>;
}
