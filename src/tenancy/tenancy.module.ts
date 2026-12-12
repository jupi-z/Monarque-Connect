import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { EventModule } from '../events/event.module.js';
import { AuthorizationService } from './authorization.service.js';
import { OrganizationController } from './organization.controller.js';
import { OrganizationService } from './organization.service.js';
import { InvitationController } from './invitation.controller.js';
import { InvitationService } from './invitation.service.js';
import { EntitlementsModule } from '../entitlements/entitlements.module.js';
import { PlatformOrganizationDirectoryController } from './platform-organization-directory.controller.js';
import { PlatformOrganizationDirectoryService } from './platform-organization-directory.service.js';

@Module({
  imports: [EventModule, AuthModule, EntitlementsModule],
  controllers: [OrganizationController, InvitationController, PlatformOrganizationDirectoryController],
  providers: [AuthorizationService, OrganizationService, InvitationService, PlatformOrganizationDirectoryService],
  exports: [AuthorizationService, OrganizationService, InvitationService, PlatformOrganizationDirectoryService],
})
export class TenancyModule {}
