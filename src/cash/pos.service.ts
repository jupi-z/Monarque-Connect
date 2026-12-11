import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type AuditAction, type PosTerminalStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import { isProductCode, type ProductCode } from '../products/product-code.js';
import type { ClosePosCashSessionDto, CreatePosTerminalDto, OpenPosCashSessionDto, PosCashAccountListQuery, PosSessionListQuery, PosTerminalListQuery } from './pos.dto.js';

type EventContext = { requestId: string; correlationId: string };
const terminalSelect = {
  id: true, organizationId: true, establishmentId: true, productCode: true, code: true,
  displayName: true, status: true, createdAt: true, updatedAt: true,
} as const;
const sessionSelect = {
  id: true, organizationId: true, establishmentId: true, productCode: true, terminalId: true,
  cashAccountId: true, operatorUserId: true, currency: true, openingCount: true, openedAt: true,
  status: true, expectedClosingAmount: true, countedClosingAmount: true, closingVariance: true,
  closingReasonCode: true, closingNote: true, closedAt: true, closedByUserId: true,
} as const;
const posCashAccountSelect = {
  id: true, organizationId: true, establishmentId: true, code: true, name: true, currency: true, status: true, createdAt: true,
} as const;
type Terminal = Prisma.PosTerminalGetPayload<{ select: typeof terminalSelect }>;
type Session = Prisma.CashSessionGetPayload<{ select: typeof sessionSelect }>;

@Injectable()
export class PosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly outbox: PrismaOutboxWriter,
  ) {}

  async listTerminals(principal: AuthPrincipal, organizationId: string, query: PosTerminalListQuery): Promise<unknown> {
    const productCode = this.product(query.productCode);
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CASH', 'pos:session:read');
    await this.authorization.assertEstablishment(context, query.establishmentId);
    const items = await this.prisma.posTerminal.findMany({
      where: { organizationId, establishmentId: query.establishmentId, productCode },
      orderBy: [{ code: 'asc' }, { id: 'asc' }],
      select: terminalSelect,
    });
    return { items: items.map((terminal) => this.serializeTerminal(terminal)) };
  }

  async listCashAccounts(principal: AuthPrincipal, organizationId: string, query: PosCashAccountListQuery): Promise<unknown> {
    const productCode = this.product(query.productCode);
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CASH', 'pos:session:read');
    await this.authorization.assertEstablishment(context, query.establishmentId);
    const limit = query.limit ?? 50;
    const cursor = query.cursor ? this.decodeCashAccountCursor(query.cursor) : undefined;
    const rows = await this.prisma.cashAccount.findMany({
      where: {
        organizationId,
        establishmentId: query.establishmentId,
        status: 'ACTIVE',
        ...(cursor ? { OR: [
          { createdAt: { gt: new Date(cursor.createdAt) } },
          { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } },
        ] } : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: posCashAccountSelect,
    });
    const pageRows = rows.slice(0, limit);
    const last = rows.length > limit ? pageRows.at(-1) : undefined;
    return {
      items: pageRows.map((row) => ({
        id: row.id,
        organizationId: row.organizationId,
        establishmentId: row.establishmentId,
        code: row.code,
        name: row.name,
        currency: row.currency.trim(),
        status: row.status,
      })),
      nextCursor: last ? Buffer.from(JSON.stringify({ createdAt: last.createdAt.toISOString(), id: last.id }), 'utf8').toString('base64url') : null,
    };
  }

  async getTerminal(principal: AuthPrincipal, organizationId: string, terminalId: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    const terminal = await this.prisma.posTerminal.findFirst({ where: { id: terminalId, organizationId }, select: terminalSelect });
    if (!terminal) throw new NotFoundException('POS terminal not found');
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, this.product(terminal.productCode), 'CASH', 'pos:session:read');
    await this.authorization.assertEstablishment(context, terminal.establishmentId);
    return this.serializeTerminal(terminal);
  }

  async createTerminal(principal: AuthPrincipal, organizationId: string, input: CreatePosTerminalDto, rawKey?: string): Promise<unknown> {
    const productCode = this.product(input.productCode);
    const establishmentId = this.uuid(input.establishmentId, 'establishmentId');
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    if (!code || !name) throw new BadRequestException('Terminal code and name are required');
    const key = this.key(rawKey);
    const hash = this.hash({ operation: 'POS_TERMINAL_CREATE', productCode, establishmentId, code, name });
    const event = this.eventContext();
    const id = randomUUID();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const context = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:terminal:manage');
        await this.authorization.assertEstablishmentInTransaction(tx, context, establishmentId);
        const replay = await this.terminalCommand(tx, organizationId, principal.userId, 'POS_TERMINAL_CREATE', key, hash);
        if (replay) return this.terminalResponse(tx, organizationId, replay.terminalId);
        const terminal = await tx.posTerminal.create({
          data: { id, organizationId, establishmentId, productCode, code, displayName: name, createdByUserId: principal.userId },
          select: terminalSelect,
        });
        await tx.posTerminalIdempotencyKey.create({ data: {
          id: randomUUID(), organizationId, actorUserId: principal.userId, operation: 'POS_TERMINAL_CREATE',
          key, payloadHash: hash, establishmentId, productCode, terminalId: terminal.id,
        } });
        await this.mutate(tx, 'POS_TERMINAL_CREATED', 'pos.terminal.created.v1', principal, organizationId, productCode, establishmentId, terminal.id, event, { terminalId: terminal.id, productCode, code });
        return this.serializeTerminal(terminal);
      });
    } catch (error) {
      if (this.isUnique(error)) return this.replayTerminalCommand(principal, organizationId, productCode, 'POS_TERMINAL_CREATE', key, hash);
      if (this.isForeignKey(error)) throw new ConflictException('Terminal scope is invalid');
      throw error;
    }
  }

  async activateTerminal(principal: AuthPrincipal, organizationId: string, terminalId: string, rawKey?: string): Promise<unknown> {
    return this.changeTerminalStatus(principal, organizationId, terminalId, 'ACTIVE', rawKey);
  }

  async deactivateTerminal(principal: AuthPrincipal, organizationId: string, terminalId: string, rawKey?: string): Promise<unknown> {
    return this.changeTerminalStatus(principal, organizationId, terminalId, 'INACTIVE', rawKey);
  }

  private async changeTerminalStatus(principal: AuthPrincipal, organizationId: string, terminalId: string, status: PosTerminalStatus, rawKey?: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    const candidate = await this.prisma.posTerminal.findFirst({ where: { id: terminalId, organizationId }, select: terminalSelect });
    if (!candidate) throw new NotFoundException('POS terminal not found');
    const productCode = this.product(candidate.productCode);
    const key = this.key(rawKey);
    const operation = status === 'ACTIVE' ? 'POS_TERMINAL_ACTIVATE' : 'POS_TERMINAL_DEACTIVATE';
    const hash = this.hash({ operation, terminalId, status });
    const event = this.eventContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const context = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:terminal:manage');
        await this.authorization.assertEstablishmentInTransaction(tx, context, candidate.establishmentId);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "pos_terminals" WHERE id = ${terminalId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        const current = await tx.posTerminal.findFirst({ where: { id: terminalId, organizationId, productCode }, select: terminalSelect });
        if (!current) throw new NotFoundException('POS terminal not found');
        const replay = await this.terminalCommand(tx, organizationId, principal.userId, operation, key, hash);
        if (replay) return this.terminalResponse(tx, organizationId, replay.terminalId);
        if (current.status !== status) {
          if (status === 'INACTIVE') {
            const openSession = await tx.cashSession.findFirst({ where: { organizationId, terminalId, status: 'OPEN' }, select: { id: true } });
            if (openSession) throw new ConflictException('A POS terminal with an open cash session cannot be deactivated');
          }
          await tx.posTerminal.update({ where: { id: terminalId }, data: { status }, select: { id: true } });
          const action: AuditAction = status === 'ACTIVE' ? 'POS_TERMINAL_ACTIVATED' : 'POS_TERMINAL_DEACTIVATED';
          const eventType = status === 'ACTIVE' ? 'pos.terminal.activated.v1' : 'pos.terminal.deactivated.v1';
          await this.mutate(tx, action, eventType, principal, organizationId, productCode, current.establishmentId, terminalId, event, { terminalId, productCode, previousStatus: current.status, status });
        }
        await tx.posTerminalIdempotencyKey.create({ data: {
          id: randomUUID(), organizationId, actorUserId: principal.userId, operation, key, payloadHash: hash,
          establishmentId: current.establishmentId, productCode, terminalId,
        } });
        return this.terminalResponse(tx, organizationId, terminalId);
      });
    } catch (error) {
      if (this.isUnique(error)) return this.replayTerminalCommand(principal, organizationId, productCode, operation, key, hash);
      throw error;
    }
  }

  async openSession(principal: AuthPrincipal, organizationId: string, input: OpenPosCashSessionDto, rawKey?: string): Promise<unknown> {
    const productCode = this.product(input.productCode);
    const establishmentId = this.uuid(input.establishmentId, 'establishmentId');
    const terminalId = this.uuid(input.terminalId, 'terminalId');
    const cashAccountId = this.uuid(input.cashAccountId, 'cashAccountId');
    const openingCount = this.nonNegativeAmount(input.openingCount, 'openingCount');
    const key = this.key(rawKey);
    const hash = this.hash({ operation: 'POS_SESSION_OPEN', productCode, establishmentId, terminalId, cashAccountId, openingCount: openingCount.toFixed(4) });
    const event = this.eventContext();
    const id = randomUUID();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const context = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:session:open');
        await this.authorization.assertEstablishmentInTransaction(tx, context, establishmentId);
        const replay = await this.sessionCommand(tx, organizationId, principal.userId, 'POS_SESSION_OPEN', key, hash);
        if (replay) return this.sessionResponse(tx, organizationId, replay.cashSessionId);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_accounts" WHERE id = ${cashAccountId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        const account = await tx.cashAccount.findFirst({ where: { id: cashAccountId, organizationId }, select: { id: true, establishmentId: true, currency: true, status: true } });
        if (!account) throw new NotFoundException('Cash account not found');
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "pos_terminals" WHERE id = ${terminalId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        const terminal = await tx.posTerminal.findFirst({ where: { id: terminalId, organizationId }, select: { id: true, establishmentId: true, productCode: true, status: true } });
        if (!terminal) throw new NotFoundException('POS terminal not found');
        if (terminal.establishmentId !== establishmentId || terminal.productCode !== productCode || account.establishmentId !== establishmentId) {
          throw new ConflictException('Terminal and cash account must share the requested organization, product, and establishment');
        }
        if (terminal.status !== 'ACTIVE') throw new ConflictException('POS terminal is inactive');
        if (account.status !== 'ACTIVE') throw new ConflictException('Cash account is inactive');
        const activeSession = await tx.cashSession.findFirst({
          where: {
            organizationId,
            status: 'OPEN',
            OR: [
              { operatorUserId: principal.userId },
              { terminalId },
              { cashAccountId },
            ],
          },
          select: { operatorUserId: true, terminalId: true, cashAccountId: true },
        });
        if (activeSession) this.throwOpenSessionConflict(activeSession, principal.userId, terminalId, cashAccountId);
        const session = await tx.cashSession.create({
          data: {
            id, organizationId, establishmentId, productCode, terminalId, cashAccountId, operatorUserId: principal.userId,
            currency: account.currency, openingCount, openedAt: new Date(),
          },
          select: sessionSelect,
        });
        await tx.cashSessionIdempotencyKey.create({ data: {
          id: randomUUID(), organizationId, actorUserId: principal.userId, operation: 'POS_SESSION_OPEN', key,
          payloadHash: hash, establishmentId, productCode, cashSessionId: session.id,
        } });
        await this.mutate(tx, 'POS_SESSION_OPENED', 'pos.session.opened.v1', principal, organizationId, productCode, establishmentId, session.id, event, {
          cashSessionId: session.id, productCode, terminalId, cashAccountId, currency: account.currency.trim(), openingCount: openingCount.toFixed(4),
        });
        return this.serializeSession(session);
      });
    } catch (error) {
      if (this.isUnique(error)) {
        const command = await this.prisma.cashSessionIdempotencyKey.findUnique({
          where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId: principal.userId, operation: 'POS_SESSION_OPEN', key } },
          select: { cashSessionId: true },
        });
        if (command) return this.replaySessionCommand(principal, organizationId, productCode, 'POS_SESSION_OPEN', key, hash);

        const activeSession = await this.prisma.cashSession.findFirst({
          where: {
            organizationId,
            status: 'OPEN',
            OR: [
              { operatorUserId: principal.userId },
              { terminalId },
              { cashAccountId },
            ],
          },
          select: { operatorUserId: true, terminalId: true, cashAccountId: true },
        });
        if (activeSession) this.throwOpenSessionConflict(activeSession, principal.userId, terminalId, cashAccountId);
        throw new ConflictException({ code: 'POS_SESSION_CONCURRENT_CONFLICT', message: 'A conflicting cash session change was committed concurrently. Refresh and try again.' });
      }
      if (this.isForeignKey(error)) throw new ConflictException('Cash session scope is invalid');
      throw error;
    }
  }

  private throwOpenSessionConflict(
    activeSession: { operatorUserId: string; terminalId: string; cashAccountId: string },
    operatorUserId: string,
    terminalId: string,
    cashAccountId: string,
  ): never {
    if (activeSession.operatorUserId === operatorUserId) {
      throw new ConflictException({ code: 'POS_OPERATOR_SESSION_ALREADY_OPEN', message: 'Close your existing cash session before opening another one.' });
    }
    if (activeSession.terminalId === terminalId) {
      throw new ConflictException({ code: 'POS_TERMINAL_SESSION_ALREADY_OPEN', message: 'This POS terminal already has an open cash session.' });
    }
    if (activeSession.cashAccountId === cashAccountId) {
      throw new ConflictException({ code: 'POS_CASH_ACCOUNT_SESSION_ALREADY_OPEN', message: 'This cash account is already used by an open POS session.' });
    }
    throw new ConflictException({ code: 'POS_SESSION_CONFLICT', message: 'An incompatible cash session is already open.' });
  }

  async listSessions(principal: AuthPrincipal, organizationId: string, query: PosSessionListQuery): Promise<unknown> {
    const productCode = this.product(query.productCode);
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CASH', 'pos:session:read');
    await this.authorization.assertEstablishment(context, query.establishmentId);
    const rows = await this.prisma.cashSession.findMany({
      where: { organizationId, establishmentId: query.establishmentId, productCode, ...(query.status ? { status: query.status } : {}) },
      orderBy: [{ openedAt: 'desc' }, { id: 'desc' }],
      take: query.limit ?? 50,
      select: sessionSelect,
    });
    return { items: rows.map((session) => this.serializeSession(session)) };
  }

  async getSession(principal: AuthPrincipal, organizationId: string, sessionId: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    return this.prisma.$transaction(async (tx) => {
      const session = await tx.cashSession.findFirst({ where: { id: sessionId, organizationId }, select: sessionSelect });
      if (!session) throw new NotFoundException('POS cash session not found');
      const context = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, this.product(session.productCode), 'CASH', 'pos:session:read');
      await this.authorization.assertEstablishmentInTransaction(tx, context, session.establishmentId);
      const expected = session.status === 'OPEN'
        ? await this.expectedSessionAmount(tx, organizationId, session.id, session.openingCount)
        : session.expectedClosingAmount;
      return this.serializeSession(session, expected);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }

  async closeSession(principal: AuthPrincipal, organizationId: string, sessionId: string, input: ClosePosCashSessionDto, rawKey?: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    const candidate = await this.prisma.cashSession.findFirst({
      where: { id: sessionId, organizationId },
      select: { productCode: true, establishmentId: true, cashAccountId: true, operatorUserId: true },
    });
    if (!candidate) throw new NotFoundException('POS cash session not found');
    const productCode = this.product(candidate.productCode);
    const countedAmount = this.nonNegativeAmount(input.countedAmount, 'countedAmount');
    const reasonCode = input.reasonCode ?? 'BALANCED';
    const note = input.note?.trim() || null;
    const key = this.key(rawKey);
    const hash = this.hash({ operation: 'POS_SESSION_CLOSE', sessionId, countedAmount: countedAmount.toFixed(4), reasonCode, note });
    const event = this.eventContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const context = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:session:close');
        await this.authorization.assertEstablishmentInTransaction(tx, context, candidate.establishmentId);
        if (candidate.operatorUserId !== principal.userId) throw new ConflictException('Only the session operator may close this session');
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_accounts" WHERE id = ${candidate.cashAccountId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_sessions" WHERE id = ${sessionId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        const session = await tx.cashSession.findFirst({ where: { id: sessionId, organizationId }, select: sessionSelect });
        if (!session) throw new NotFoundException('POS cash session not found');
        const replay = await this.sessionCommand(tx, organizationId, principal.userId, 'POS_SESSION_CLOSE', key, hash);
        if (replay) return this.sessionResponse(tx, organizationId, replay.cashSessionId);
        if (session.status !== 'OPEN') throw new ConflictException('POS cash session is already closed');
        const expected = await this.expectedSessionAmount(tx, organizationId, session.id, session.openingCount);
        const variance = countedAmount.sub(expected);
        if (!variance.isZero() && (reasonCode !== 'CASH_VARIANCE' || !note)) {
          throw new BadRequestException({
            code: 'CASH_VARIANCE_NOTE_REQUIRED',
            message: 'A non-zero cash variance requires reasonCode CASH_VARIANCE and a non-empty note',
          });
        }
        if (variance.isZero() && reasonCode === 'CASH_VARIANCE') {
          throw new BadRequestException('CASH_VARIANCE reason requires a non-zero variance');
        }
        const closedAt = new Date();
        const updated = await tx.cashSession.updateMany({
          where: { id: session.id, organizationId, status: 'OPEN' },
          data: { status: 'CLOSED', expectedClosingAmount: expected, countedClosingAmount: countedAmount, closingVariance: variance, closingReasonCode: reasonCode, closingNote: note, closedAt, closedByUserId: principal.userId },
        });
        if (updated.count !== 1) throw new ConflictException('POS cash session changed concurrently');
        const closed = await tx.cashSession.findFirstOrThrow({ where: { id: session.id, organizationId }, select: sessionSelect });
        await tx.cashSessionIdempotencyKey.create({ data: {
          id: randomUUID(), organizationId, actorUserId: principal.userId, operation: 'POS_SESSION_CLOSE', key,
          payloadHash: hash, establishmentId: session.establishmentId, productCode, cashSessionId: session.id,
        } });
        await this.mutate(tx, 'POS_SESSION_CLOSED', 'pos.session.closed.v1', principal, organizationId, productCode, session.establishmentId, session.id, event, {
          cashSessionId: session.id, productCode, cashAccountId: session.cashAccountId, currency: session.currency.trim(),
          expectedAmount: expected.toFixed(4), countedAmount: countedAmount.toFixed(4), varianceAmount: variance.toFixed(4), reasonCode, noteRecorded: Boolean(note),
        });
        return this.serializeSession(closed);
      });
    } catch (error) {
      if (this.isUnique(error)) return this.replaySessionCommand(principal, organizationId, productCode, 'POS_SESSION_CLOSE', key, hash);
      throw error;
    }
  }

  private async terminalCommand(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, operation: string, key: string, hash: string): Promise<{ terminalId: string } | null> {
    const row = await tx.posTerminalIdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId, operation, key } }, select: { terminalId: true, payloadHash: true } });
    if (!row) return null;
    if (row.payloadHash !== hash) throw new ConflictException('Idempotency-Key was already used with a different command');
    return row;
  }

  private async sessionCommand(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, operation: string, key: string, hash: string): Promise<{ cashSessionId: string } | null> {
    const row = await tx.cashSessionIdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId, operation, key } }, select: { cashSessionId: true, payloadHash: true } });
    if (!row) return null;
    if (row.payloadHash !== hash) throw new ConflictException('Idempotency-Key was already used with a different command');
    return row;
  }

  private async replayTerminalCommand(principal: AuthPrincipal, organizationId: string, productCode: ProductCode, operation: string, key: string, hash: string): Promise<unknown> {
    const row = await this.prisma.posTerminalIdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId: principal.userId, operation, key } }, select: { terminalId: true, payloadHash: true, establishmentId: true } });
    if (!row || row.payloadHash !== hash) throw new ConflictException('Idempotency-Key could not be replayed');
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CASH', 'pos:terminal:manage');
    await this.authorization.assertEstablishment(context, row.establishmentId);
    return this.serializeTerminal(await this.prisma.posTerminal.findFirstOrThrow({ where: { id: row.terminalId, organizationId, productCode }, select: terminalSelect }));
  }

  private async replaySessionCommand(principal: AuthPrincipal, organizationId: string, productCode: ProductCode, operation: string, key: string, hash: string): Promise<unknown> {
    const row = await this.prisma.cashSessionIdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId: principal.userId, operation, key } }, select: { cashSessionId: true, payloadHash: true, establishmentId: true } });
    if (!row || row.payloadHash !== hash) throw new ConflictException('Idempotency-Key could not be replayed');
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CASH', operation === 'POS_SESSION_OPEN' ? 'pos:session:open' : 'pos:session:close');
    await this.authorization.assertEstablishment(context, row.establishmentId);
    return this.serializeSession(await this.prisma.cashSession.findFirstOrThrow({ where: { id: row.cashSessionId, organizationId, productCode }, select: sessionSelect }));
  }

  private async terminalResponse(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<unknown> {
    return this.serializeTerminal(await tx.posTerminal.findFirstOrThrow({ where: { id, organizationId }, select: terminalSelect }));
  }

  private async sessionResponse(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<unknown> {
    return this.serializeSession(await tx.cashSession.findFirstOrThrow({ where: { id, organizationId }, select: sessionSelect }));
  }

  private serializeTerminal(row: Terminal): unknown {
    return { id: row.id, organizationId: row.organizationId, establishmentId: row.establishmentId, productCode: row.productCode, code: row.code, name: row.displayName, status: row.status, createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
  }

  private async expectedSessionAmount(tx: Prisma.TransactionClient, organizationId: string, sessionId: string, openingCount: Prisma.Decimal): Promise<Prisma.Decimal> {
    const [incoming, outgoing] = await Promise.all([
      tx.cashMovement.aggregate({ where: { organizationId, cashSessionId: sessionId, direction: 'IN' }, _sum: { amount: true } }),
      tx.cashMovement.aggregate({ where: { organizationId, cashSessionId: sessionId, direction: 'OUT' }, _sum: { amount: true } }),
    ]);
    return openingCount.add(incoming._sum.amount ?? new Prisma.Decimal(0)).sub(outgoing._sum.amount ?? new Prisma.Decimal(0));
  }

  private serializeSession(row: Session, expectedAmount: Prisma.Decimal | null = row.expectedClosingAmount): unknown {
    return {
      id: row.id, organizationId: row.organizationId, productCode: row.productCode, establishmentId: row.establishmentId,
      terminalId: row.terminalId, cashAccountId: row.cashAccountId, operatorUserId: row.operatorUserId,
      currency: row.currency.trim(), status: row.status, openedAt: row.openedAt.toISOString(), closedAt: row.closedAt?.toISOString() ?? null,
      openingCount: row.openingCount.toFixed(4), expectedAmount: expectedAmount?.toFixed(4) ?? null,
      countedAmount: row.countedClosingAmount?.toFixed(4) ?? null, varianceAmount: row.closingVariance?.toFixed(4) ?? null,
      closedByUserId: row.closedByUserId, closingReasonCode: row.closingReasonCode, closingNote: row.closingNote,
    };
  }

  private async mutate(tx: Prisma.TransactionClient, action: AuditAction, eventType: string, principal: AuthPrincipal, organizationId: string, productCode: ProductCode, establishmentId: string, aggregateId: string, context: EventContext, payload: Record<string, unknown>): Promise<void> {
    await tx.auditEvent.create({ data: { id: randomUUID(), action, actorUserId: principal.userId, organizationId, establishmentId, targetType: eventType.startsWith('pos.terminal.') ? 'PosTerminal' : 'CashSession', targetId: aggregateId, requestId: context.requestId, correlationId: context.correlationId, metadataJson: payload as Prisma.InputJsonValue } });
    await this.outbox.enqueue(tx, createDomainEvent({ eventType, eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: eventType.startsWith('pos.terminal.') ? 'PosTerminal' : 'CashSession', id: aggregateId }, organizationId, establishmentId, productCode, correlationId: context.correlationId, requestId: context.requestId, dataClassification: 'CONFIDENTIAL', purpose: 'pos-cash-operations', payload }));
  }

  private product(value: string): ProductCode {
    if (!isProductCode(value)) throw new BadRequestException('Product code is invalid');
    return value;
  }

  private decodeCashAccountCursor(value: string): { createdAt: string; id: string } {
    try {
      if (value.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error();
      const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as { createdAt?: unknown; id?: unknown };
      if (typeof decoded.createdAt !== 'string' || !Number.isFinite(Date.parse(decoded.createdAt))
        || typeof decoded.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(decoded.id)) {
        throw new Error();
      }
      return { createdAt: decoded.createdAt, id: decoded.id };
    } catch {
      throw new BadRequestException('Cursor is invalid');
    }
  }

  private nonNegativeAmount(value: string, field: string): Prisma.Decimal {
    const amount = new Prisma.Decimal(value);
    if (!amount.isFinite() || amount.lt(0) || amount.decimalPlaces() > 4 || amount.gte('1000000000000000')) throw new BadRequestException(`${field} must be non-negative with at most four fractional digits`);
    return amount;
  }

  private uuid(value: string, field: string): string {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new BadRequestException(`${field} must be a UUID`);
    return value;
  }

  private key(value?: string): string {
    if (!value?.trim() || value.trim().length < 16 || value.length > 200 || /[\r\n]/.test(value)) throw new BadRequestException('Idempotency-Key must contain 16 to 200 valid characters');
    return value.trim();
  }

  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
  private eventContext(): EventContext { const current = currentEventContext(); return current?.requestId ? { requestId: current.requestId, correlationId: current.correlationId } : createRequestContext(); }
  private isUnique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'; }
  private isForeignKey(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003'; }
}
