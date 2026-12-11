export type QuotaPeriodBasis = 'BILLING_PERIOD' | 'UTC_CALENDAR_MONTH';
export type QuotaPeriodMode = 'CAPACITY' | 'PERIODIC';
export type QuotaBillingPeriod = 'MONTHLY' | 'YEARLY';

export function quotaPeriodKey(
  mode: QuotaPeriodMode,
  billingPeriod: QuotaBillingPeriod,
  at: Date,
  periodBasis: QuotaPeriodBasis = 'BILLING_PERIOD',
): string {
  if (mode === 'CAPACITY') return 'CURRENT';

  const year = at.getUTCFullYear();
  if (periodBasis === 'UTC_CALENDAR_MONTH') {
    return `${year}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
  }

  return billingPeriod === 'YEARLY' ? `${year}` : `${year}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}
