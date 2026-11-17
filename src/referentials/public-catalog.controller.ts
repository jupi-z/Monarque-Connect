import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Put, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PublicCatalogListQuery, PublicCatalogOfferParams, PublicCatalogParams, PublishCatalogOfferDto, PublishCatalogOfferParams } from './public-catalog.dto.js';
import { PublicCatalogService } from './public-catalog.service.js';

@Controller('public/v1/products/:productCode/organizations/:organizationId/establishments/:establishmentId/catalog/offers')
export class PublicCatalogReadController {
  constructor(private readonly catalog: PublicCatalogService) {}

  @Get()
  list(@Param() params: PublicCatalogParams, @Query() query: PublicCatalogListQuery): Promise<unknown> {
    return this.catalog.list(params.productCode, params.organizationId, params.establishmentId, query);
  }

  @Get(':offerId')
  get(@Param() params: PublicCatalogOfferParams): Promise<unknown> {
    return this.catalog.get(params.productCode, params.organizationId, params.establishmentId, params.offerId);
  }
}

@Controller('organizations/:organizationId/catalog/offers/:offerId/publications/:establishmentId')
@UseGuards(AuthGuard)
export class PublicCatalogPublicationController {
  constructor(private readonly catalog: PublicCatalogService) {}

  @Put()
  publish(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: PublishCatalogOfferParams, @Headers('idempotency-key') key: string | undefined, @Body() input: PublishCatalogOfferDto): Promise<unknown> {
    return this.catalog.publish(principal, params.organizationId, params.offerId, params.establishmentId, input, key);
  }

  @Delete()
  @HttpCode(204)
  async unpublish(@CurrentPrincipal() principal: AuthPrincipal, @Param() params: PublishCatalogOfferParams, @Headers('idempotency-key') key: string | undefined): Promise<void> {
    await this.catalog.unpublish(principal, params.organizationId, params.offerId, params.establishmentId, key);
  }
}
