import { Controller, Get, Param, ParseUUIDPipe, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PlatformAuthorizationService } from '../entitlements/platform-authorization.service.js';
import { EconomicUsageQuery } from './economic-usage.dto.js';
import { EconomicUsageService } from './economic-usage.service.js';

@Controller('platform/economics/organizations')
@UseGuards(AuthGuard)
export class EconomicUsageController {
  constructor(
    private readonly platformAuthorization: PlatformAuthorizationService,
    private readonly usage: EconomicUsageService,
  ) {}

  @Get(':organizationId/usage')
  organizationUsage(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', ParseUUIDPipe) organizationId: string,
    @Query() query: EconomicUsageQuery,
  ) {
    this.platformAuthorization.assertPlatformAdmin(principal);
    return this.usage.organizationUsage(organizationId, query.from, query.to);
  }

}
