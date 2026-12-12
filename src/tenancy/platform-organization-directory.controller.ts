import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PlatformAuthorizationService } from '../entitlements/platform-authorization.service.js';
import { PlatformOrganizationDirectoryQuery } from './platform-organization-directory.dto.js';
import { PlatformOrganizationDirectoryService } from './platform-organization-directory.service.js';

@Controller('platform/organizations')
@UseGuards(AuthGuard)
export class PlatformOrganizationDirectoryController {
  constructor(
    private readonly platformAuthorization: PlatformAuthorizationService,
    private readonly organizations: PlatformOrganizationDirectoryService,
  ) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Query() query: PlatformOrganizationDirectoryQuery) {
    this.platformAuthorization.assertPlatformAdmin(principal);
    return this.organizations.list(query);
  }
}
