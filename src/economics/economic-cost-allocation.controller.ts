import { Body, Controller, Get, Headers, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PlatformAuthorizationService } from '../entitlements/platform-authorization.service.js';
import { EconomicCostAllocationsQuery, RecordEconomicCostAllocationDto, ReviewEconomicCostDto } from './economic-cost.dto.js';
import { EconomicCostAllocationService } from './economic-cost-allocation.service.js';

@Controller('platform/economics')
@UseGuards(AuthGuard)
export class EconomicCostAllocationController {
  constructor(
    private readonly platformAuthorization: PlatformAuthorizationService,
    private readonly allocations: EconomicCostAllocationService,
  ) {}

  @Get('cost-allocations')
  list(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: EconomicCostAllocationsQuery) {
    this.platformAuthorization.assertPlatformAdmin(principal);
    return this.allocations.list(query);
  }

  @Post('cost-records/:sourceId/allocations')
  create(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('sourceId', ParseUUIDPipe) sourceId: string,
    @Body() input: RecordEconomicCostAllocationDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.allocations.create(this.platformAuthorization.assertPlatformAdmin(principal), sourceId, input, idempotencyKey);
  }

  @Post('cost-allocations/:id/review')
  @HttpCode(HttpStatus.OK)
  review(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() input: ReviewEconomicCostDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ) {
    return this.allocations.review(this.platformAuthorization.assertPlatformAdmin(principal), id, input, idempotencyKey);
  }
}
