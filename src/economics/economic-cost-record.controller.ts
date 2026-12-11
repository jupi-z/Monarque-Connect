import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PlatformAuthorizationService } from '../entitlements/platform-authorization.service.js';
import { EconomicCostRecordsQuery, RecordEconomicCostDto, ReviewEconomicCostDto } from './economic-cost.dto.js';
import { EconomicCostRecordService } from './economic-cost-record.service.js';

@Controller('platform/economics/cost-records')
@UseGuards(AuthGuard)
export class EconomicCostRecordController {
  constructor(
    private readonly platformAuthorization: PlatformAuthorizationService,
    private readonly costs: EconomicCostRecordService,
  ) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: EconomicCostRecordsQuery) {
    this.platformAuthorization.assertPlatformAdmin(principal);
    return this.costs.list(query);
  }

  @Post()
  record(@CurrentPrincipal() principal: AuthPrincipal, @Body() input: RecordEconomicCostDto, @Headers('idempotency-key') idempotencyKey?: string) {
    return this.costs.record(this.platformAuthorization.assertPlatformAdmin(principal), input, idempotencyKey);
  }

  @Post(':id/review')
  @HttpCode(HttpStatus.OK)
  review(@CurrentPrincipal() principal: AuthPrincipal, @Param('id', ParseUUIDPipe) id: string, @Body() input: ReviewEconomicCostDto, @Headers('idempotency-key') idempotencyKey?: string) {
    return this.costs.review(this.platformAuthorization.assertPlatformAdmin(principal), id, input, idempotencyKey);
  }
}
