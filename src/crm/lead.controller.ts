import { Body, Controller, Get, Headers, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { ConvertLeadToOpportunityDto, CreateLeadDto, LeadListQuery, LeadParams, OrganizationLeadParams, TransitionLeadDto } from './lead.dto.js';
import { LeadConversionService } from './lead-conversion.service.js';
import { LeadService } from './lead.service.js';

@Controller('organizations/:organizationId/leads')
@UseGuards(AuthGuard)
export class LeadController {
  constructor(private readonly leads: LeadService, private readonly conversions: LeadConversionService) {}

  @Get()
  async list(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationLeadParams, @Query() query: LeadListQuery): Promise<unknown> { return this.leads.list(principal, params.organizationId, query); }

  @Get(':leadId')
  async get(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: LeadParams): Promise<unknown> { return this.leads.get(principal, params.organizationId, params.leadId); }

  @Post()
  async create(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: OrganizationLeadParams, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() input: CreateLeadDto): Promise<unknown> { return this.leads.create(principal, params.organizationId, input, idempotencyKey); }

  @Post(':leadId/status')
  @HttpCode(200)
  async transition(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: LeadParams, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() input: TransitionLeadDto): Promise<unknown> { return this.leads.transition(principal, params.organizationId, params.leadId, input, idempotencyKey); }

  @Post(':leadId/convert-to-opportunity')
  async convert(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: LeadParams, @Headers('idempotency-key') idempotencyKey: string | undefined, @Body() input: ConvertLeadToOpportunityDto): Promise<unknown> { return this.conversions.convert(principal, params.organizationId, params.leadId, input, idempotencyKey); }
}
