import { Body, Controller, Headers, HttpCode, Param, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { ConfirmPosSaleDto } from './confirm-pos-sale.dto.js';
import { PosSaleService } from './pos-sale.service.js';

@Controller('organizations/:organizationId/pos/sales')
@UseGuards(AuthGuard)
export class PosSaleController {
  constructor(private readonly sales: PosSaleService) {}

  @Post('confirm')
  @HttpCode(201)
  async confirm(
    @CurrentPrincipal() principal: AuthPrincipal,
    @Param('organizationId') organizationId: string,
    @Headers('idempotency-key') key: string | undefined,
    @Body() input: ConfirmPosSaleDto,
    @Res({ passthrough: true }) response: Response,
  ): Promise<Record<string, unknown>> {
    const result = await this.sales.confirm(principal, organizationId, input, key);
    response.status(result.replayed ? 200 : 201);
    return result.sale;
  }
}
