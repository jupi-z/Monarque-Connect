import { Body, Controller, Headers, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { CommercialDocumentRenderRequestDto } from './documents.dto.js';
import { CommercialDocumentRenderService } from './commercial-document-render.service.js';

@Controller('organizations/:organizationId/pos')
@UseGuards(AuthGuard)
export class CommercialDocumentRenderController {
  constructor(private readonly renders: CommercialDocumentRenderService) {}

  @Post('sales/:posSaleId/receipt')
  async saleReceipt(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', new ParseUUIDPipe({ version: '4' })) organizationId: string,
    @Param('posSaleId', new ParseUUIDPipe({ version: '4' })) sourceId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() input: CommercialDocumentRenderRequestDto,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.renders.createSaleReceipt(principal, organizationId, sourceId, input, key);
    response.status((result as { replayed?: boolean }).replayed ? 200 : 201).json(result);
  }

  @Post('refunds/:posRefundId/receipt')
  async refundReceipt(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId', new ParseUUIDPipe({ version: '4' })) organizationId: string,
    @Param('posRefundId', new ParseUUIDPipe({ version: '4' })) sourceId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() input: CommercialDocumentRenderRequestDto,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.renders.createRefundReceipt(principal, organizationId, sourceId, input, key);
    response.status((result as { replayed?: boolean }).replayed ? 200 : 201).json(result);
  }
}
