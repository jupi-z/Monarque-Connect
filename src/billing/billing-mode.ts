import { ConflictException } from '@nestjs/common';

export function assertCommercialBillingEnabled(): void {
  const pilotFreeMode = process.env.PILOT_FREE_MODE === 'true' || process.env.PILOT_FREE_MODE === '1';
  if (pilotFreeMode) {
    throw new ConflictException('Commercial billing is disabled in the free pilot environment');
  }
}
