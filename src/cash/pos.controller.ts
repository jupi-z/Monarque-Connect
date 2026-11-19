import { Body, Controller, Get, Headers, HttpCode, Param, ParseUUIDPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from '../auth/auth.guard.js';
import { CurrentPrincipal } from '../auth/auth.decorators.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { ClosePosCashSessionDto, CreatePosTerminalDto, OpenPosCashSessionDto, PosCashAccountListQuery, PosSessionListQuery, PosTerminalListQuery, PosTerminalStatusCommandDto } from './pos.dto.js';
import { PosService } from './pos.service.js';

@Controller('organizations/:organizationId/pos/terminals')
@UseGuards(AuthGuard)
export class PosTerminalController {
  constructor(private readonly pos: PosService) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Query() query: PosTerminalListQuery): Promise<unknown> {
    return this.pos.listTerminals(principal, organizationId, query);
  }

  @Post()
  create(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Headers('idempotency-key') key: string | undefined, @Body() input: CreatePosTerminalDto): Promise<unknown> {
    return this.pos.createTerminal(principal, organizationId, input, key);
  }

  @Get(':terminalId')
  get(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Param('terminalId', new ParseUUIDPipe({ version: '4' })) terminalId: string): Promise<unknown> {
    return this.pos.getTerminal(principal, organizationId, terminalId);
  }

  @Post(':terminalId/deactivate')
  @HttpCode(200)
  deactivate(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Param('terminalId') terminalId: string, @Headers('idempotency-key') key: string | undefined, @Body() _input: PosTerminalStatusCommandDto): Promise<unknown> {
    void _input;
    return this.pos.deactivateTerminal(principal, organizationId, terminalId, key);
  }

  @Post(':terminalId/activate')
  @HttpCode(200)
  activate(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Param('terminalId') terminalId: string, @Headers('idempotency-key') key: string | undefined, @Body() _input: PosTerminalStatusCommandDto): Promise<unknown> {
    void _input;
    return this.pos.activateTerminal(principal, organizationId, terminalId, key);
  }
}

@Controller('organizations/:organizationId/pos/cash-accounts')
@UseGuards(AuthGuard)
export class PosCashAccountController {
  constructor(private readonly pos: PosService) {}

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Query() query: PosCashAccountListQuery): Promise<unknown> {
    return this.pos.listCashAccounts(principal, organizationId, query);
  }
}

@Controller('organizations/:organizationId/pos/sessions')
@UseGuards(AuthGuard)
export class PosCashSessionController {
  constructor(private readonly pos: PosService) {}

  @Post()
  open(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Headers('idempotency-key') key: string | undefined, @Body() input: OpenPosCashSessionDto): Promise<unknown> {
    return this.pos.openSession(principal, organizationId, input, key);
  }

  @Get()
  list(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Query() query: PosSessionListQuery): Promise<unknown> {
    return this.pos.listSessions(principal, organizationId, query);
  }

  @Get(':cashSessionId')
  get(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Param('cashSessionId', new ParseUUIDPipe({ version: '4' })) sessionId: string): Promise<unknown> {
    return this.pos.getSession(principal, organizationId, sessionId);
  }

  @Post(':cashSessionId/close')
  @HttpCode(200)
  close(@CurrentPrincipal() principal: AuthPrincipal, @Param('organizationId') organizationId: string, @Param('cashSessionId', new ParseUUIDPipe({ version: '4' })) sessionId: string, @Headers('idempotency-key') key: string | undefined, @Body() input: ClosePosCashSessionDto): Promise<unknown> {
    return this.pos.closeSession(principal, organizationId, sessionId, input, key);
  }
}
