import { describe, expect, it } from 'vitest';
import { quotaPeriodKey } from '../../src/entitlements/quota-period.js';

describe('quota period keys', () => {
  it('keeps capacity quotas independent of billing periods', () => {
    expect(quotaPeriodKey('CAPACITY', 'YEARLY', new Date('2026-12-31T23:59:59.000Z'))).toBe('CURRENT');
  });

  it('preserves the existing billing-period basis by default', () => {
    const at = new Date('2026-12-31T23:59:59.000Z');
    expect(quotaPeriodKey('PERIODIC', 'MONTHLY', at)).toBe('2026-12');
    expect(quotaPeriodKey('PERIODIC', 'YEARLY', at)).toBe('2026');
  });

  it('uses UTC calendar months for annual subscriptions when explicitly configured', () => {
    expect(quotaPeriodKey('PERIODIC', 'YEARLY', new Date('2026-12-31T23:59:59.000Z'), 'UTC_CALENDAR_MONTH')).toBe('2026-12');
    expect(quotaPeriodKey('PERIODIC', 'YEARLY', new Date('2027-01-01T00:00:00.000Z'), 'UTC_CALENDAR_MONTH')).toBe('2027-01');
  });

  it('treats the input timestamp in UTC at month boundaries', () => {
    expect(quotaPeriodKey('PERIODIC', 'MONTHLY', new Date('2026-12-31T23:30:00-02:00'), 'UTC_CALENDAR_MONTH')).toBe('2027-01');
  });
});
