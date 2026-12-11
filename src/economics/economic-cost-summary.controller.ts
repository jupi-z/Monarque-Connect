import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PlatformAuthorizationService } from '../entitlements/platform-authorization.service.js';
import { EconomicCostSummaryQuery } from './economic-cost-summary.dto.js';
import { EconomicCostRecordService } from './economic-cost-record.service.js';

@Controller('platform/economics')
@UseGuards(AuthGuard)
export class EconomicCostSummaryController {
  constructor(
    private readonly platformAuthorization: PlatformAuthorizationService,
    private readonly costs: EconomicCostRecordService,
  ) {}

  @Get('cost-summary')
  summary(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: EconomicCostSummaryQuery) {
    this.platformAuthorization.assertPlatformAdmin(principal);
    return this.costs.summary(query.from, query.to);
  }
}
