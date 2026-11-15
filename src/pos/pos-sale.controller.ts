import { Body, Controller, Headers, Param, ParseUUIDPipe, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { ConfirmPosSaleDto } from './confirm-pos-sale.dto.js';
import { PosSaleService } from './pos-sale.service.js';
import { RefundPosSaleDto } from './refund-pos-sale.dto.js';

@Controller('organizations/:organizationId/pos/sales')
@UseGuards(AuthGuard)
export class PosSaleController {
  constructor(private readonly sales: PosSaleService) {}

  @Post('confirm')
  async confirm(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId') organizationId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() input: ConfirmPosSaleDto,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.sales.confirm(principal, organizationId, input, key);
    response.status(result.replayed ? 200 : 201).json(result.sale);
  }

  @Post(':posSaleId/refund')
  async refund(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId') organizationId: string,
    @Param('posSaleId', new ParseUUIDPipe({ version: '4' })) posSaleId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() input: RefundPosSaleDto,
    @Res() response: Response,
  ): Promise<void> {
    const result = await this.sales.refund(principal, organizationId, posSaleId, input, key);
    response.status(result.replayed ? 200 : 201).json(result.refund);
  }
}
