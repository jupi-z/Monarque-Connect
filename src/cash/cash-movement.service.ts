import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type AuditAction, type CashMovementDirection, type CashMovementSourceType } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import type { CashMovementListQuery, CorrectCashMovementDto, CreateCashMovementDto, CreateCashTransferDto } from './cash.dto.js';

type Cursor = { createdAt: string; id: string };
type Context = { requestId: string; correlationId: string };
const select = { id: true, organizationId: true, establishmentId: true, cashAccountId: true, cashSessionId: true, direction: true, amount: true, currency: true, occurredAt: true, reason: true, sourceType: true, sourceId: true, correctedMovementId: true, createdByUserId: true, createdAt: true } as const;
type Movement = Prisma.CashMovementGetPayload<{ select: typeof select }>;

@Injectable()
export class CashMovementService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: AuthorizationService, private readonly outbox: PrismaOutboxWriter) {}

  /** Records a non-POS invoice cash receipt in the operator's open POS session. */
  async recordInvoiceCashReceipt(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    input: { organizationId: string; establishmentId: string; productCode: string; cashSessionId: string; paymentRecordId: string; invoiceId: string; amount: Prisma.Decimal; currency: string },
    context: { requestId: string; correlationId: string },
  ): Promise<{ id: string }> {
    const candidate = await tx.cashSession.findFirst({ where: { id: input.cashSessionId, organizationId: input.organizationId },
      select: { terminalId: true, cashAccountId: true } });
    if (!candidate) throw new NotFoundException('POS cash session not found');

    await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_accounts" WHERE id = ${candidate.cashAccountId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "pos_terminals" WHERE id = ${candidate.terminalId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`);
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_sessions" WHERE id = ${input.cashSessionId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`);

    const [account, terminal, session, payment] = await Promise.all([
      tx.cashAccount.findFirst({ where: { id: candidate.cashAccountId, organizationId: input.organizationId }, select: { id: true, establishmentId: true, currency: true, status: true } }),
      tx.posTerminal.findFirst({ where: { id: candidate.terminalId, organizationId: input.organizationId }, select: { id: true, establishmentId: true, productCode: true, status: true } }),
      tx.cashSession.findFirst({ where: { id: input.cashSessionId, organizationId: input.organizationId }, select: { id: true, establishmentId: true, productCode: true, terminalId: true, cashAccountId: true, operatorUserId: true, currency: true, status: true } }),
      tx.paymentRecord.findFirst({ where: { id: input.paymentRecordId, organizationId: input.organizationId, invoiceId: input.invoiceId, establishmentId: input.establishmentId, productCode: input.productCode, amount: input.amount, currency: input.currency, methodCode: 'CASH', status: 'RECORDED', reversalOfId: null }, select: { id: true } }),
    ]);
    if (!account || !terminal || !session) throw new NotFoundException('POS terminal, cash session, or account not found');
    if (session.establishmentId !== input.establishmentId || session.productCode !== input.productCode
      || session.terminalId !== terminal.id || session.cashAccountId !== account.id
      || terminal.establishmentId !== input.establishmentId || terminal.productCode !== input.productCode
      || account.establishmentId !== input.establishmentId || account.currency.trim() !== input.currency
      || session.currency.trim() !== input.currency) {
      throw new ConflictException('Cash session, account, invoice, and currency scopes do not match');
    }
    if (session.operatorUserId !== principal.userId) throw new ConflictException('Invoice cash receipt requires the active cash-session operator');
    if (session.status !== 'OPEN' || terminal.status !== 'ACTIVE' || account.status !== 'ACTIVE') {
      throw new ConflictException('POS cash session, terminal, or account is inactive');
    }
    if (!payment) throw new ConflictException('Cash receipt does not match its canonical invoice payment');
    if (!input.amount.isFinite() || input.amount.lte(0) || input.amount.decimalPlaces() > 4) throw new BadRequestException('Invoice cash receipt amount is invalid');
    const existing = await tx.cashMovement.findFirst({ where: { organizationId: input.organizationId, sourceType: 'PAYMENT_RECORD', sourceId: input.paymentRecordId }, select: { id: true } });
    if (existing) throw new ConflictException('Cash movement already exists for this payment record');

    const id = randomUUID();
    await tx.cashMovement.create({ data: { id, organizationId: input.organizationId, establishmentId: input.establishmentId,
      cashAccountId: account.id, cashSessionId: session.id, productCode: input.productCode, direction: 'IN', amount: input.amount,
      currency: input.currency, occurredAt: new Date(), reason: 'Invoice cash receipt', sourceType: 'PAYMENT_RECORD', sourceId: input.paymentRecordId,
      createdByUserId: principal.userId } });
    await this.mutate(tx, 'CASH_MOVEMENT_CREATED', 'cash.movement.created.v1', principal, input.organizationId,
      input.establishmentId, id, context, { invoiceId: input.invoiceId, paymentRecordId: input.paymentRecordId,
        cashSessionId: session.id, cashAccountId: account.id, direction: 'IN', amount: input.amount.toFixed(4), currency: input.currency });
    return { id };
  }

  /** Internal POS receipt port. A sale records the amount applied, never the tendered cash. */
  async recordPosSaleReceipt(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    input: { organizationId: string; establishmentId: string; productCode: string; cashAccountId: string; cashSessionId: string; posSaleId: string; paymentRecordId: string; currency: string; amountApplied: Prisma.Decimal },
    context: Context,
  ): Promise<{ id: string }> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_accounts" WHERE id = ${input.cashAccountId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`);
    const account = await tx.cashAccount.findFirst({
      where: { id: input.cashAccountId, organizationId: input.organizationId },
      select: { id: true, establishmentId: true, currency: true, status: true },
    });
    if (!account) throw new NotFoundException('Cash account not found');
    if (account.establishmentId !== input.establishmentId || account.currency.trim() !== input.currency || account.status !== 'ACTIVE') {
      throw new ConflictException('POS cash account scope, currency, or status changed');
    }
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_sessions" WHERE id = ${input.cashSessionId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`);
    const session = await tx.cashSession.findFirst({
      where: { id: input.cashSessionId, organizationId: input.organizationId },
      select: { id: true, establishmentId: true, productCode: true, cashAccountId: true, currency: true, status: true },
    });
    if (!session || session.establishmentId !== input.establishmentId || session.productCode !== input.productCode
      || session.cashAccountId !== input.cashAccountId || session.currency.trim() !== input.currency || session.status !== 'OPEN') {
      throw new ConflictException('POS cash session is closed or its scope changed');
    }
    if (!input.amountApplied.isFinite() || input.amountApplied.lte(0) || input.amountApplied.decimalPlaces() > 4) {
      throw new BadRequestException('POS cash receipt amount is invalid');
    }
    const id = randomUUID();
    await tx.cashMovement.create({ data: {
      id, organizationId: input.organizationId, establishmentId: input.establishmentId, cashAccountId: input.cashAccountId,
      cashSessionId: input.cashSessionId, posSaleId: input.posSaleId, productCode: input.productCode,
      direction: 'IN', amount: input.amountApplied, currency: input.currency, occurredAt: new Date(),
      reason: 'POS sale payment', sourceType: 'PAYMENT_RECORD', sourceId: input.paymentRecordId,
      createdByUserId: principal.userId,
    } });
    await this.mutate(tx, 'CASH_MOVEMENT_CREATED', 'cash.movement.created.v1', principal, input.organizationId,
      input.establishmentId, id, context, {
        posSaleId: input.posSaleId, paymentRecordId: input.paymentRecordId, cashSessionId: input.cashSessionId,
        cashAccountId: input.cashAccountId, direction: 'IN', amount: input.amountApplied.toFixed(4), currency: input.currency,
      });
    return { id };
  }

  /** Internal POS refund port. The refund is paid only from its current open cash session. */
  async recordPosSaleRefund(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    input: { organizationId: string; establishmentId: string; productCode: string; cashAccountId: string; cashSessionId: string; originalPaymentRecordId: string; reversalPaymentRecordId: string; amount: Prisma.Decimal; currency: string },
    context: Context,
  ): Promise<{ id: string }> {
    const account = await this.lockAccount(tx, input.organizationId, input.cashAccountId);
    if (account.status !== 'ACTIVE' || account.establishmentId !== input.establishmentId || account.currency.trim() !== input.currency) {
      throw new ConflictException('POS refund cash account scope, currency, or status changed');
    }
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_sessions" WHERE id = ${input.cashSessionId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`);
    const session = await tx.cashSession.findFirst({ where: { id: input.cashSessionId, organizationId: input.organizationId },
      select: { id: true, establishmentId: true, productCode: true, cashAccountId: true, operatorUserId: true, currency: true, status: true, openingCount: true } });
    if (!session || session.establishmentId !== input.establishmentId || session.productCode !== input.productCode
      || session.cashAccountId !== input.cashAccountId || session.currency.trim() !== input.currency || session.status !== 'OPEN'
      || session.operatorUserId !== principal.userId) {
      throw new ConflictException('POS refund requires the authorized operator current open cash session');
    }
    if (!input.amount.isFinite() || input.amount.lte(0) || input.amount.decimalPlaces() > 4) {
      throw new BadRequestException('POS refund amount is invalid');
    }
    const reversal = await tx.paymentRecord.findFirst({ where: { id: input.reversalPaymentRecordId, organizationId: input.organizationId,
      productCode: input.productCode, establishmentId: input.establishmentId, methodCode: 'REVERSAL', status: 'REVERSED',
      reversalOfId: input.originalPaymentRecordId, amount: input.amount, currency: input.currency }, select: { id: true } });
    if (!reversal) throw new ConflictException('POS cash refund does not match its canonical payment reversal');
    const alreadyWritten = await tx.cashMovement.findFirst({ where: { organizationId: input.organizationId, sourceType: 'PAYMENT_RECORD', sourceId: reversal.id }, select: { id: true } });
    if (alreadyWritten) throw new ConflictException('POS refund cash movement already exists');
    const [sessionIn, sessionOut] = await Promise.all([
      tx.cashMovement.aggregate({ where: { organizationId: input.organizationId, cashSessionId: session.id, direction: 'IN' }, _sum: { amount: true } }),
      tx.cashMovement.aggregate({ where: { organizationId: input.organizationId, cashSessionId: session.id, direction: 'OUT' }, _sum: { amount: true } }),
    ]);
    const sessionBalance = session.openingCount.add(sessionIn._sum.amount ?? new Prisma.Decimal(0)).sub(sessionOut._sum.amount ?? new Prisma.Decimal(0));
    if (sessionBalance.lt(input.amount)) throw new ConflictException('POS cash session has insufficient counted cash for this refund');
    const id = randomUUID();
    await tx.cashMovement.create({ data: { id, organizationId: input.organizationId, establishmentId: input.establishmentId,
      cashAccountId: account.id, cashSessionId: session.id, productCode: input.productCode, direction: 'OUT', amount: input.amount,
      currency: input.currency, occurredAt: new Date(), reason: 'POS sale refund', sourceType: 'PAYMENT_RECORD', sourceId: reversal.id,
      createdByUserId: principal.userId } });
    await this.mutate(tx, 'CASH_MOVEMENT_CREATED', 'cash.movement.created.v1', principal, input.organizationId,
      input.establishmentId, id, context, { direction: 'OUT', amount: input.amount.toFixed(4), currency: input.currency,
        cashSessionId: session.id, cashAccountId: account.id, paymentRecordId: reversal.id, originalPaymentRecordId: input.originalPaymentRecordId });
    return { id };
  }

  async list(principal: AuthPrincipal, organizationId: string, query: CashMovementListQuery): Promise<unknown> {
    const context = await this.authorization.requireModule(principal, organizationId, 'CASH', 'cash:read');
    if (query.establishmentId) await this.authorization.assertEstablishment(context, query.establishmentId);
    if (query.cashAccountId) { const account = await this.prisma.cashAccount.findFirst({ where: { id: query.cashAccountId, organizationId }, select: { establishmentId: true } }); if (!account) throw new NotFoundException('Cash account not found'); await this.authorization.assertEstablishment(context, account.establishmentId); }
    const establishments = query.establishmentId ? [query.establishmentId] : context.scopeMode === 'SELECTED_ESTABLISHMENTS' ? Array.from(context.establishmentIds) : undefined;
    const cursor = query.cursor ? this.decodeCursor(query.cursor) : undefined; const limit = query.limit ?? 20;
    const rows = await this.prisma.cashMovement.findMany({ where: { organizationId, ...(establishments ? { establishmentId: { in: establishments } } : {}), ...(query.cashAccountId ? { cashAccountId: query.cashAccountId } : {}), ...(cursor ? { OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] } : {}) }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], take: limit + 1, select });
    const next = rows.length > limit ? rows[limit - 1] : undefined;
    return { items: rows.slice(0, limit).map((row) => this.serialize(row)), nextCursor: next ? this.encodeCursor({ createdAt: next.createdAt.toISOString(), id: next.id }) : null };
  }

  async create(principal: AuthPrincipal, organizationId: string, input: CreateCashMovementDto, rawKey?: string): Promise<unknown> {
    const context = await this.authorization.requireModule(principal, organizationId, 'CASH', 'cash:write');
    await this.authorization.assertEstablishment(context, input.establishmentId);
    if (!input.reason?.trim()) throw new BadRequestException('Reason is required');
    const key = this.key(rawKey); const amount = this.amount(input.amount); const occurredAt = this.date(input.occurredAt); this.validateSource(input.sourceType, input.sourceId); const hash = this.hash({ operation: 'CASH_MOVEMENT_CREATE', input }); const event = this.eventContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const account = await this.lockAccount(tx, organizationId, input.cashAccountId);
        this.assertAccount(account, input.establishmentId);
        const existing = await this.findCommand(tx, organizationId, principal.userId, 'CASH_MOVEMENT_CREATE', key, hash);
        if (existing?.movementId) return this.responseFromTx(tx, organizationId, existing.movementId);
        await this.assertNoOpenPosSession(tx, organizationId, account.id);
        await this.assertSource(tx, organizationId, input.establishmentId, input.sourceType, input.sourceId, account.currency, input.direction, amount);
        if (account.status !== 'ACTIVE') throw new ConflictException('Cash account is inactive');
        await this.assertSufficient(tx, organizationId, account.id, input.direction, amount);
        const movement = await tx.cashMovement.create({ data: { id: randomUUID(), organizationId, establishmentId: input.establishmentId, cashAccountId: account.id, direction: input.direction, amount, currency: account.currency, occurredAt, reason: input.reason.trim(), sourceType: input.sourceType ?? null, sourceId: input.sourceId ?? null, idempotencyKey: key, createdByUserId: principal.userId }, select });
        await tx.cashMovementIdempotencyKey.create({ data: { id: randomUUID(), organizationId, actorUserId: principal.userId, operation: 'CASH_MOVEMENT_CREATE', key, payloadHash: hash, establishmentId: movement.establishmentId, movementId: movement.id } });
        await this.mutate(tx, 'CASH_MOVEMENT_CREATED', 'cash.movement.created', principal, organizationId, movement.establishmentId, movement.id, event, { movementId: movement.id, cashAccountId: account.id, direction: movement.direction, amount: amount.toFixed(4), currency: account.currency, sourceType: movement.sourceType, sourceId: movement.sourceId });
        return this.serialize(movement);
      });
    } catch (error) { if (this.unique(error)) return this.replayMovement(principal, organizationId, 'CASH_MOVEMENT_CREATE', key, hash); throw error; }
  }

  async correct(principal: AuthPrincipal, organizationId: string, movementId: string, input: CorrectCashMovementDto, rawKey?: string): Promise<unknown> {
    const context = await this.authorization.requireModule(principal, organizationId, 'CASH', 'cash:write'); if (!input.reason?.trim()) throw new BadRequestException('Reason is required'); const key = this.key(rawKey); const hash = this.hash({ operation: 'CASH_MOVEMENT_CORRECT', movementId, input }); const event = this.eventContext();
    const original = await this.prisma.cashMovement.findFirst({ where: { id: movementId, organizationId }, select }); if (!original) throw new NotFoundException('Cash movement not found'); await this.authorization.assertEstablishment(context, original.establishmentId);
    return this.prisma.$transaction(async (tx) => {
      const account = await this.lockAccount(tx, organizationId, original.cashAccountId); const existing = await this.findCommand(tx, organizationId, principal.userId, 'CASH_MOVEMENT_CORRECT', key, hash); if (existing?.movementId) return this.responseFromTx(tx, organizationId, existing.movementId);
      const current = await tx.cashMovement.findFirst({ where: { id: movementId, organizationId }, select }); if (!current) throw new NotFoundException();
      if (current.cashSessionId) throw new ConflictException('POS cash movements require the POS compensation workflow');
      await this.assertNoOpenPosSession(tx, organizationId, account.id);
      const priorCorrection = await tx.cashMovement.findFirst({ where: { organizationId, correctedMovementId: movementId }, select: { id: true } }); if (priorCorrection) throw new ConflictException('Cash movement already corrected');
      if (account.status !== 'ACTIVE') throw new ConflictException('Cash account is inactive');
      const direction: CashMovementDirection = current.direction === 'IN' ? 'OUT' : 'IN'; await this.assertSufficient(tx, organizationId, account.id, direction, current.amount);
      const correction = await tx.cashMovement.create({ data: { id: randomUUID(), organizationId, establishmentId: current.establishmentId, cashAccountId: current.cashAccountId, direction, amount: current.amount, currency: current.currency, occurredAt: new Date(), reason: input.reason.trim(), sourceType: 'CORRECTION', sourceId: current.id, correctedMovementId: current.id, idempotencyKey: key, createdByUserId: principal.userId }, select });
      await tx.cashMovementIdempotencyKey.create({ data: { id: randomUUID(), organizationId, actorUserId: principal.userId, operation: 'CASH_MOVEMENT_CORRECT', key, payloadHash: hash, establishmentId: correction.establishmentId, movementId: correction.id } });
      await this.mutate(tx, 'CASH_MOVEMENT_CORRECTED', 'cash.movement.corrected', principal, organizationId, correction.establishmentId, correction.id, event, { movementId: correction.id, correctedMovementId: current.id, amount: correction.amount.toFixed(4), currency: correction.currency, reason: correction.reason });
      return this.serialize(correction);
    });
  }

  async transfer(principal: AuthPrincipal, organizationId: string, input: CreateCashTransferDto, rawKey?: string): Promise<unknown> {
    const context = await this.authorization.requireModule(principal, organizationId, 'CASH', 'cash:write'); await this.authorization.assertEstablishment(context, input.establishmentId); if (!input.reason?.trim()) throw new BadRequestException('Reason is required'); const key = this.key(rawKey); const amount = this.amount(input.amount); const occurredAt = this.date(input.occurredAt); if (input.sourceCashAccountId === input.destinationCashAccountId) throw new BadRequestException('Transfer accounts must differ'); const hash = this.hash({ operation: 'CASH_TRANSFER_CREATE', input }); const event = this.eventContext();
    return this.prisma.$transaction(async (tx) => {
      const existing = await this.findCommand(tx, organizationId, principal.userId, 'CASH_TRANSFER_CREATE', key, hash); if (existing?.transferId) return this.transferResponse(tx, organizationId, existing.transferId);
      const ids = [input.sourceCashAccountId, input.destinationCashAccountId].sort(); for (const id of ids) await this.lockAccount(tx, organizationId, id);
      for (const id of ids) await this.assertNoOpenPosSession(tx, organizationId, id);
      const source = await tx.cashAccount.findFirst({ where: { id: input.sourceCashAccountId, organizationId }, select: { id: true, establishmentId: true, currency: true, status: true } }); const destination = await tx.cashAccount.findFirst({ where: { id: input.destinationCashAccountId, organizationId }, select: { id: true, establishmentId: true, currency: true, status: true } });
      if (!source || !destination) throw new NotFoundException('Cash account not found'); if (source.establishmentId !== input.establishmentId || destination.establishmentId !== input.establishmentId) throw new ConflictException('Transfer accounts must share the establishment'); if (source.currency.trim() !== destination.currency.trim()) throw new ConflictException('Transfer accounts must share the currency'); if (source.status !== 'ACTIVE' || destination.status !== 'ACTIVE') throw new ConflictException('Cash accounts must be active'); await this.assertSufficient(tx, organizationId, source.id, 'OUT', amount);
      const transferId = randomUUID(); const out = await tx.cashMovement.create({ data: { id: randomUUID(), organizationId, establishmentId: input.establishmentId, cashAccountId: source.id, direction: 'OUT', amount, currency: source.currency, occurredAt, reason: input.reason.trim(), sourceType: 'TRANSFER', sourceId: transferId, transferId, idempotencyKey: `${key}:out`, createdByUserId: principal.userId }, select }); const incoming = await tx.cashMovement.create({ data: { id: randomUUID(), organizationId, establishmentId: input.establishmentId, cashAccountId: destination.id, direction: 'IN', amount, currency: destination.currency, occurredAt, reason: input.reason.trim(), sourceType: 'TRANSFER', sourceId: transferId, transferId, idempotencyKey: `${key}:in`, createdByUserId: principal.userId }, select });
      await tx.cashMovementIdempotencyKey.create({ data: { id: randomUUID(), organizationId, actorUserId: principal.userId, operation: 'CASH_TRANSFER_CREATE', key, payloadHash: hash, establishmentId: input.establishmentId, transferId } }); await this.mutate(tx, 'CASH_TRANSFER_CREATED', 'cash.transfer.created', principal, organizationId, input.establishmentId, transferId, event, { transferId, amount: amount.toFixed(4), currency: source.currency, sourceCashAccountId: source.id, destinationCashAccountId: destination.id, movementIds: [out.id, incoming.id] }); return this.transferSerialized(transferId, input.establishmentId, amount, source.currency, source.id, destination.id, [out, incoming]);
    });
  }

  private async lockAccount(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<{ id: string; establishmentId: string; currency: string; status: 'ACTIVE' | 'INACTIVE' }> { await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_accounts" WHERE id = ${id}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`); const account = await tx.cashAccount.findFirst({ where: { id, organizationId }, select: { id: true, establishmentId: true, currency: true, status: true } }); if (!account) throw new NotFoundException('Cash account not found'); return account; }
  private async assertNoOpenPosSession(tx: Prisma.TransactionClient, organizationId: string, cashAccountId: string): Promise<void> { const session = await tx.cashSession.findFirst({ where: { organizationId, cashAccountId, status: 'OPEN' }, select: { id: true } }); if (session) throw new ConflictException('Cash account is controlled by an open POS session'); }
  private assertAccount(account: { establishmentId: string; currency: string; status: string }, establishmentId: string): void { if (account.establishmentId !== establishmentId) throw new ConflictException('Cash account is outside the establishment'); }
  private async assertSufficient(tx: Prisma.TransactionClient, organizationId: string, accountId: string, direction: CashMovementDirection, amount: Prisma.Decimal): Promise<void> { if (direction !== 'OUT') return; const [ins, outs] = await Promise.all([tx.cashMovement.aggregate({ where: { organizationId, cashAccountId: accountId, direction: 'IN' }, _sum: { amount: true } }), tx.cashMovement.aggregate({ where: { organizationId, cashAccountId: accountId, direction: 'OUT' }, _sum: { amount: true } })]); if ((ins._sum.amount ?? new Prisma.Decimal(0)).sub(outs._sum.amount ?? new Prisma.Decimal(0)).lt(amount)) throw new ConflictException('Cash account has insufficient balance'); }
  private async assertSource(tx: Prisma.TransactionClient, organizationId: string, establishmentId: string, type?: Extract<CashMovementSourceType, 'PAYMENT_RECORD' | 'EXPENSE'>, id?: string, currency?: string, direction?: CashMovementDirection, amount?: Prisma.Decimal): Promise<void> {
    if (!type && !id) return;
    if (!type || !id) throw new BadRequestException('Source type and source id must be provided together');
    if (type === 'EXPENSE') {
      const row = await tx.expense.findFirst({ where: { id, organizationId }, select: { establishmentId: true, status: true, currency: true, amount: true } });
      if (!row || row.establishmentId !== establishmentId || row.status !== 'RECORDED' || row.currency.trim() !== currency?.trim()
        || direction !== 'OUT' || !amount?.eq(row.amount)) throw new ConflictException('Expense source is invalid');
      return;
    }
    const row = await tx.paymentRecord.findFirst({ where: { id, organizationId }, select: { establishmentId: true, status: true, currency: true, amount: true } });
    if (!row || row.establishmentId !== establishmentId || row.status !== 'RECORDED' || row.currency.trim() !== currency?.trim()
      || direction !== 'IN' || !amount?.eq(row.amount)) throw new ConflictException('Payment record source is invalid');
  }
  private validateSource(type?: string, id?: string): void { if ((type && !id) || (!type && id)) throw new BadRequestException('Source type and source id must be provided together'); }
  private async findCommand(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, operation: string, key: string, hash: string): Promise<{ movementId: string | null; transferId: string | null } | null> { const row = await tx.cashMovementIdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId, operation, key } }, select: { movementId: true, transferId: true, payloadHash: true } }); if (!row) return null; if (row.payloadHash !== hash) throw new ConflictException('Idempotency-Key was already used with a different command'); return row; }
  private async replayMovement(principal: AuthPrincipal, organizationId: string, operation: string, key: string, hash: string): Promise<unknown> { const row = await this.prisma.cashMovementIdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId: principal.userId, operation, key } }, select: { movementId: true, payloadHash: true } }); if (!row?.movementId || row.payloadHash !== hash) throw new ConflictException('Idempotency-Key could not be replayed'); return this.response(principal, organizationId, row.movementId); }
  private async response(principal: AuthPrincipal, organizationId: string, id: string): Promise<unknown> { const row = await this.prisma.cashMovement.findFirst({ where: { id, organizationId }, select }); if (!row) throw new NotFoundException(); return this.serialize(row); }
  private async responseFromTx(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<unknown> { const row = await tx.cashMovement.findFirstOrThrow({ where: { id, organizationId }, select }); return this.serialize(row); }
  private async transferResponse(tx: Prisma.TransactionClient, organizationId: string, transferId: string): Promise<unknown> { const rows = await tx.cashMovement.findMany({ where: { organizationId, transferId }, orderBy: { direction: 'asc' }, select }); if (rows.length !== 2) throw new NotFoundException(); const out = rows.find((x) => x.direction === 'OUT')!; const incoming = rows.find((x) => x.direction === 'IN')!; return this.transferSerialized(transferId, out.establishmentId, out.amount, out.currency, out.cashAccountId, incoming.cashAccountId, [out, incoming]); }
  private serialize(row: Movement): unknown { return { id: row.id, organizationId: row.organizationId, establishmentId: row.establishmentId, cashAccountId: row.cashAccountId, direction: row.direction, amount: row.amount.toFixed(4), currency: row.currency.trim(), occurredAt: row.occurredAt.toISOString(), reason: row.reason, sourceType: row.sourceType, sourceId: row.sourceId, correctedMovementId: row.correctedMovementId, createdBy: row.createdByUserId, createdAt: row.createdAt.toISOString() }; }
  private transferSerialized(id: string, establishmentId: string, amount: Prisma.Decimal, currency: string, source: string, destination: string, movements: Movement[]): unknown { const first = movements[0]!; return { id, organizationId: first.organizationId, establishmentId, amount: amount.toFixed(4), currency: currency.trim(), sourceCashAccountId: source, destinationCashAccountId: destination, movements: movements.map((m) => this.serialize(m)), createdAt: first.createdAt.toISOString() }; }
  private async mutate(tx: Prisma.TransactionClient, action: AuditAction, eventType: string, principal: AuthPrincipal, organizationId: string, establishmentId: string, id: string, context: Context, payload: Record<string, unknown>): Promise<void> { await tx.auditEvent.create({ data: { id: randomUUID(), action, actorUserId: principal.userId, organizationId, establishmentId, targetType: eventType === 'cash.transfer.created' ? 'CashTransfer' : 'CashMovement', targetId: id, requestId: context.requestId, correlationId: context.correlationId, metadataJson: payload as Prisma.InputJsonValue } }); await this.outbox.enqueue(tx, createDomainEvent({ eventType, eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: eventType === 'cash.transfer.created' ? 'CashTransfer' : 'CashMovement', id }, organizationId, establishmentId, correlationId: context.correlationId, requestId: context.requestId, dataClassification: 'CONFIDENTIAL', purpose: 'cash-operations', payload })); }
  private amount(value: string): Prisma.Decimal { const result = new Prisma.Decimal(value); if (!result.isFinite() || result.lte(0) || result.decimalPlaces() > 4) throw new BadRequestException('Amount must be positive with at most four decimals'); return result; }
  private date(value: string): Date { const date = new Date(value); if (Number.isNaN(date.getTime())) throw new BadRequestException('occurredAt is invalid'); return date; }
  private key(value?: string): string { if (!value?.trim() || value.length > 200 || /[\r\n]/.test(value)) throw new BadRequestException('Idempotency-Key is required and invalid'); return value.trim(); }
  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
  private eventContext(): Context { const current = currentEventContext(); return current?.requestId ? { requestId: current.requestId, correlationId: current.correlationId } : createRequestContext(); }
  private unique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'; }
  private encodeCursor(cursor: Cursor): string { return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url'); }
  private decodeCursor(value: string): Cursor { try { const p = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<Cursor>; if (!p.id || !p.createdAt || Number.isNaN(Date.parse(p.createdAt))) throw new Error(); return { id: p.id, createdAt: p.createdAt }; } catch { throw new BadRequestException('Cursor is invalid'); } }
}
