import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { CapabilitiesQuery, CreateEstablishmentDto, CreateOrganizationDto, EstablishmentIdParam, ModuleCodeParam, OrganizationIdParam, UpdateEstablishmentDto, UpdateModuleActivationDto, UpdateOrganizationDto } from './organization.dto.js';
import { UpdateMembershipDto } from './membership.dto.js';
import { CreateOwnerTransferDto, OwnerTransferIdParam } from './owner-transfer.dto.js';
import { OrganizationService } from './organization.service.js';

@Controller('organizations')
@UseGuards(AuthGuard)
export class OrganizationController {
  constructor(private readonly organizations: OrganizationService) {}

  @Get()
  async list(@CurrentPrincipal() principal: AuthPrincipal): Promise<unknown> { return this.organizations.list(principal); }

  @Post()
  async create(@CurrentPrincipal() principal: AuthPrincipal, @Body() input: CreateOrganizationDto): Promise<unknown> { return this.organizations.create(principal, input); }

  @Get(':organizationId')
  async get(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam): Promise<unknown> { return this.organizations.get(principal, params.organizationId); }

  @Patch(':organizationId')
  async update(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam, @Body() input: UpdateOrganizationDto): Promise<unknown> { return this.organizations.update(principal, params.organizationId, input); }

  @Get(':organizationId/establishments')
  async establishments(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam): Promise<unknown> { return this.organizations.establishments(principal, params.organizationId); }

  @Post(':organizationId/establishments')
  async createEstablishment(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam, @Body() input: CreateEstablishmentDto): Promise<unknown> { return this.organizations.createEstablishment(principal, params.organizationId, input); }

  @Get(':organizationId/establishments/:establishmentId')
  async getEstablishment(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: EstablishmentIdParam): Promise<unknown> { return this.organizations.getEstablishment(principal, params.organizationId, params.establishmentId); }

  @Patch(':organizationId/establishments/:establishmentId')
  async updateEstablishment(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: EstablishmentIdParam, @Body() input: UpdateEstablishmentDto): Promise<unknown> { return this.organizations.updateEstablishment(principal, params.organizationId, params.establishmentId, input); }

  @Get(':organizationId/members')
  async members(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam): Promise<unknown> { return this.organizations.members(principal, params.organizationId); }

  @Patch(':organizationId/members/:membershipId')
  async updateMember(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Param('membershipId') membershipId: string, @Body() input: UpdateMembershipDto): Promise<unknown> { return this.organizations.updateMember(principal, organizationId, membershipId, input); }

  @Get(':organizationId/owner-transfer')
  async getOwnerTransfer(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam): Promise<unknown> { return this.organizations.getOwnerTransfer(principal, params.organizationId); }

  @Post(':organizationId/owner-transfer')
  async createOwnerTransfer(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam, @Body() input: CreateOwnerTransferDto): Promise<unknown> { return this.organizations.createOwnerTransfer(principal, params.organizationId, input); }

  @Post(':organizationId/owner-transfer/:transferId/accept')
  @HttpCode(200)
  async acceptOwnerTransfer(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OwnerTransferIdParam): Promise<unknown> { return this.organizations.acceptOwnerTransfer(principal, params.organizationId, params.transferId); }

  @Post(':organizationId/owner-transfer/:transferId/reject')
  @HttpCode(200)
  async rejectOwnerTransfer(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OwnerTransferIdParam): Promise<unknown> { return this.organizations.rejectOwnerTransfer(principal, params.organizationId, params.transferId); }

  @Post(':organizationId/owner-transfer/:transferId/cancel')
  @HttpCode(200)
  async cancelOwnerTransfer(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OwnerTransferIdParam): Promise<unknown> { return this.organizations.cancelOwnerTransfer(principal, params.organizationId, params.transferId); }

  @Get(':organizationId/capabilities')
  async capabilities(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam, @Query() query: CapabilitiesQuery): Promise<unknown> { return this.organizations.capabilities(principal, params.organizationId, query.establishmentId); }

  @Get(':organizationId/modules')
  async modules(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam): Promise<unknown> { return this.organizations.modules(principal, params.organizationId); }

  @Get(':organizationId/quotas')
  async quotas(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationIdParam): Promise<unknown> { return this.organizations.quotas(principal, params.organizationId); }

  @Patch(':organizationId/modules/:moduleCode')
  async updateModuleActivation(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: ModuleCodeParam, @Body() input: UpdateModuleActivationDto): Promise<unknown> { return this.organizations.updateModuleActivation(principal, params.organizationId, params.moduleCode, input.enabled, input.reason); }
}
