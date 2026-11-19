import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { Prisma, type TaxMode } from '@prisma/client';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PrismaService } from '../database/prisma.service.js';
import { EffectiveEntitlementsService } from '../entitlements/effective-entitlements.service.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { InventoryMovementService } from '../inventory/inventory-movement.service.js';
import { PricingQuoteService, type PosConsumablePricingQuote } from '../pricing/pricing-quote.service.js';
import { isProductCode, type ProductCode } from '../products/product-code.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import { CashMovementService } from '../cash/cash-movement.service.js';
import { PosSalesTransactionPort, type PosSalesLineSnapshot } from '../sales/pos-sales-transaction.port.js';
import type { ConfirmPosSaleDto } from './confirm-pos-sale.dto.js';
import type { RefundPosSaleDto } from './refund-pos-sale.dto.js';
import type { PosSaleListQuery } from './pos-sale-read.dto.js';

const Decimal = Prisma.Decimal;
const MAX_MONEY = new Decimal('1000000000000000');
type EventContext = { requestId: string; correlationId: string };
type PreparedLine = PosSalesLineSnapshot & {
  itemTrackInventory: boolean;
  normalizedQuantity: string;
  inventoryWarehouseId: string | null;
  targetCurrency: string;
};

const posSaleReadSelect = {
  id: true,
  organizationId: true,
  establishmentId: true,
  productCode: true,
  terminalId: true,
  cashSessionId: true,
  salesOrderId: true,
  invoiceId: true,
  paymentRecordId: true,
  currency: true,
  amountTendered: true,
  amountApplied: true,
  changeDue: true,
  confirmedAt: true,
  salesOrder: { select: { number: true, totalNet: true, totalTax: true, totalGross: true } },
  invoice: { select: { number: true } },
  cashPaymentMovement: { select: { id: true } },
  lines: {
    orderBy: { lineIndex: 'asc' },
    select: {
      id: true,
      lineIndex: true,
      invoiceLine: { select: { itemNameSnapshot: true, descriptionSnapshot: true, quantity: true, unitSnapshot: true } },
      inventoryMovement: { select: { id: true } },
    },
  },
  refunds: { select: { id: true, refundedAt: true }, take: 1 },
} as const;

type PosSaleReadCursor = { confirmedAt: string; id: string; organizationId: string; productCode: string; establishmentId?: string; refundStatus?: 'ELIGIBLE' | 'REFUNDED'; q?: string };

@Injectable()
export class PosSaleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly entitlements: EffectiveEntitlementsService,
    private readonly quotes: PricingQuoteService,
    private readonly sales: PosSalesTransactionPort,
    private readonly cashMovements: CashMovementService,
    private readonly inventoryMovements: InventoryMovementService,
    private readonly outbox: PrismaOutboxWriter,
  ) {}

  async list(principal: AuthPrincipal, organizationId: string, query: PosSaleListQuery): Promise<unknown> {
    if (!isProductCode(query.productCode)) throw new BadRequestException('Product code is invalid');
    const productCode = query.productCode;
    const search = query.q?.trim() || undefined;
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CASH', 'pos:reports:read');
    if (query.establishmentId) await this.authorization.assertEstablishment(context, query.establishmentId);
    const establishmentIds = query.establishmentId
      ? [query.establishmentId]
      : context.scopeMode === 'SELECTED_ESTABLISHMENTS' ? Array.from(context.establishmentIds) : undefined;
    const cursor = query.cursor ? this.decodeReadCursor(query.cursor, organizationId, productCode, query.establishmentId, query.refundStatus, search) : undefined;
    const disjunctiveFilters: Prisma.PosSaleWhereInput[] = [];
    if (search) {
      disjunctiveFilters.push({ OR: [{ salesOrder: { number: { contains: search, mode: 'insensitive' } } }, { invoice: { number: { contains: search, mode: 'insensitive' } } }] });
    }
    if (cursor) {
      disjunctiveFilters.push({ OR: [{ confirmedAt: { lt: new Date(cursor.confirmedAt) } }, { confirmedAt: new Date(cursor.confirmedAt), id: { lt: cursor.id } }] });
    }
    const rows = await this.prisma.posSale.findMany({
      where: {
        organizationId,
        productCode,
        ...(establishmentIds ? { establishmentId: { in: establishmentIds } } : {}),
        ...(query.refundStatus === 'ELIGIBLE' ? { refunds: { none: {} }, cashPaymentMovement: { isNot: null }, amountApplied: { gt: 0 }, lines: { some: {} } } : {}),
        ...(query.refundStatus === 'REFUNDED' ? { refunds: { some: {} } } : {}),
        ...(disjunctiveFilters.length ? { AND: disjunctiveFilters } : {}),
      },
      orderBy: [{ confirmedAt: 'desc' }, { id: 'desc' }],
      take: (query.limit ?? 20) + 1,
      select: posSaleReadSelect,
    });
    const limit = query.limit ?? 20;
    const items = rows.slice(0, limit).map((row) => this.serializeSaleRead(row));
    const next = rows.length > limit ? rows[limit - 1] : undefined;
    return { items, nextCursor: next ? this.encodeReadCursor({ confirmedAt: next.confirmedAt.toISOString(), id: next.id, organizationId, productCode, ...(query.establishmentId ? { establishmentId: query.establishmentId } : {}), ...(query.refundStatus ? { refundStatus: query.refundStatus } : {}), ...(search ? { q: search } : {}) }) : null };
  }

  async get(principal: AuthPrincipal, organizationId: string, posSaleId: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    const candidate = await this.prisma.posSale.findFirst({ where: { id: posSaleId, organizationId }, select: { productCode: true, establishmentId: true } });
    if (!candidate || !isProductCode(candidate.productCode)) throw new NotFoundException('POS sale not found');
    const productCode = candidate.productCode;
    const context = await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CASH', 'pos:reports:read');
    await this.authorization.assertEstablishment(context, candidate.establishmentId);
    const row = await this.prisma.posSale.findFirst({ where: { id: posSaleId, organizationId, productCode }, select: posSaleReadSelect });
    if (!row) throw new NotFoundException('POS sale not found');
    return this.serializeSaleRead(row);
  }

  async confirm(
    principal: AuthPrincipal,
    organizationId: string,
    input: ConfirmPosSaleDto,
    rawIdempotencyKey?: string,
  ): Promise<{ replayed: boolean; sale: Record<string, unknown> }> {
    const key = this.idempotencyKey(rawIdempotencyKey);
    if (!isProductCode(input.productCode)) throw new BadRequestException('Product code is invalid');
    const productCode = input.productCode;
    if (new Set(input.lines.map((line) => line.pricingQuoteId)).size !== input.lines.length) {
      throw new BadRequestException('A pricing quote may appear only once in a POS sale');
    }
    const tendered = this.parsePositiveMoney(input.tender.amountTendered, 'amountTendered');
    const keyToken = this.hash(`${organizationId}:${input.productCode}:${principal.userId}:POS_SALE_CONFIRM:${key}`);
    const inputHash = this.hash(JSON.stringify({
      operation: 'POS_SALE_CONFIRM', productCode, establishmentId: input.establishmentId,
      terminalId: input.terminalId, cashSessionId: input.cashSessionId, partyId: input.partyId ?? null,
      lines: input.lines.map((line) => ({ pricingQuoteId: line.pricingQuoteId, warehouseId: line.warehouseId ?? null })),
      tender: { cashAccountId: input.tender.cashAccountId, amountTendered: tendered.toFixed(4) },
    }));
    const event = currentEventContext();
    const context: EventContext = event?.requestId
      ? { requestId: event.requestId, correlationId: event.correlationId }
      : createRequestContext();

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const auth = await this.authorization.requireModuleForProductInTransaction(
          tx, principal, organizationId, input.productCode as ProductCode, 'CASH', 'pos:sale:create',
        );
        await this.authorization.requireModuleForProductInTransaction(
          tx, principal, organizationId, input.productCode as ProductCode, 'CASH', 'pos:tender:cash',
        );

        // Resolve the scoped receipt before validating mutable request references. This keeps every
        // same-key divergent command a 409, while an identical replay still revalidates current access.
        const prior = await tx.posSale.findFirst({
          where: { organizationId, productCode, idempotencyKey: keyToken },
          select: { id: true, createdByUserId: true, inputHash: true, establishmentId: true },
        });
        if (prior) {
          if (prior.createdByUserId !== principal.userId || prior.inputHash !== inputHash) {
            throw new ConflictException('Idempotency-Key was already used with a different POS sale command');
          }
          await this.authorization.assertEstablishmentInTransaction(tx, auth, prior.establishmentId);
          return { replayed: true, sale: await this.saleResponse(tx, organizationId, productCode, prior.id) };
        }
        await this.authorization.assertEstablishmentInTransaction(tx, auth, input.establishmentId);

        const sessionCandidate = await tx.cashSession.findFirst({
          where: { id: input.cashSessionId, organizationId },
          select: { cashAccountId: true, productCode: true, establishmentId: true, terminalId: true, operatorUserId: true },
        });
        if (!sessionCandidate) throw new NotFoundException('POS cash session not found');
        if (sessionCandidate.cashAccountId !== input.tender.cashAccountId) throw new ConflictException('Tender cash account does not belong to the requested session');

        // Follow the account -> terminal -> session lock order used by session open/close.
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_accounts" WHERE id = ${input.tender.cashAccountId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "pos_terminals" WHERE id = ${input.terminalId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_sessions" WHERE id = ${input.cashSessionId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);

        const existing = await tx.posSale.findFirst({
          where: { organizationId, productCode: input.productCode, idempotencyKey: keyToken },
          select: { id: true, createdByUserId: true, inputHash: true },
        });
        if (existing) {
          if (existing.createdByUserId !== principal.userId || existing.inputHash !== inputHash) {
            throw new ConflictException('Idempotency-Key was already used with a different POS sale command');
          }
          return { replayed: true, sale: await this.saleResponse(tx, organizationId, input.productCode, existing.id) };
        }

        const [terminal, session, cashAccount] = await Promise.all([
          tx.posTerminal.findFirst({ where: { id: input.terminalId, organizationId }, select: { id: true, establishmentId: true, productCode: true, status: true } }),
          tx.cashSession.findFirst({ where: { id: input.cashSessionId, organizationId }, select: { id: true, establishmentId: true, productCode: true, terminalId: true, cashAccountId: true, operatorUserId: true, currency: true, status: true } }),
          tx.cashAccount.findFirst({ where: { id: input.tender.cashAccountId, organizationId }, select: { id: true, establishmentId: true, currency: true, status: true } }),
        ]);
        if (!terminal || !session || !cashAccount) throw new NotFoundException('POS terminal, cash session, or account not found');
        if (session.establishmentId !== input.establishmentId || session.productCode !== input.productCode
          || session.terminalId !== terminal.id || terminal.establishmentId !== input.establishmentId || terminal.productCode !== input.productCode
          || session.cashAccountId !== cashAccount.id || cashAccount.establishmentId !== input.establishmentId) {
          throw new ConflictException('POS terminal, session, account, and establishment scopes do not match');
        }
        if (session.operatorUserId !== principal.userId) throw new ForbiddenException('Only the active cash-session operator may confirm a sale');
        if (terminal.status !== 'ACTIVE' || cashAccount.status !== 'ACTIVE') throw new ConflictException('POS terminal or cash account is inactive');
        if (session.status !== 'OPEN') throw new ConflictException('POS cash session is closed');

        const [seller, establishmentSnapshot] = await Promise.all([
          tx.organization.findUnique({ where: { id: organizationId }, select: { name: true, legalName: true } }),
          tx.establishment.findFirst({ where: { id: input.establishmentId, organizationId }, select: { name: true } }),
        ]);
        if (!seller || !establishmentSnapshot) throw new NotFoundException('POS sale organization or establishment not found');
        const sellerNameSnapshot = (seller.legalName?.trim() || seller.name.trim()).slice(0, 200);
        const establishmentNameSnapshot = establishmentSnapshot.name.trim().slice(0, 160);
        if (!sellerNameSnapshot || !establishmentNameSnapshot) throw new ConflictException('POS sale presentation snapshot is unavailable');

        const confirmedAt = new Date();
        const currency = session.currency.trim().toUpperCase();
        if (cashAccount.currency.trim().toUpperCase() !== currency) throw new ConflictException('Cash account currency differs from the session');
        const currencyDefinition = await tx.currencyDefinition.findFirst({ where: { code: currency, active: true }, select: { code: true, minorUnitDigits: true } });
        if (!currencyDefinition) throw new UnprocessableEntityException('The POS settlement currency is not active');
        const roundedTender = tendered.toDecimalPlaces(currencyDefinition.minorUnitDigits, Decimal.ROUND_HALF_UP);
        if (!roundedTender.eq(tendered)) throw new BadRequestException('Tender amount exceeds the settlement currency precision');

        if (input.partyId) {
          const party = await tx.businessParty.findFirst({ where: { id: input.partyId, organizationId, active: true }, select: { id: true } });
          if (!party) throw new NotFoundException('Business party not found');
        }

        const quotes: PosConsumablePricingQuote[] = [];
        for (const line of input.lines) {
          const quote = await this.quotes.resolveForPosSale(tx, {
            organizationId, productCode: input.productCode as ProductCode, establishmentId: input.establishmentId,
            quoteId: line.pricingQuoteId, at: confirmedAt,
          });
          quotes.push(quote);
        }
        const prepared = quotes.map((quote, index) => this.prepareLine(quote, input.lines[index]!.warehouseId ?? null, currencyDefinition.minorUnitDigits));
        if (prepared.some((line) => line.targetCurrency !== currency)) {
          throw new UnprocessableEntityException('Every pricing quote must be valued in the active cash-session currency');
        }
        if (prepared.some((line) => line.itemTrackInventory)) {
          const projection = await this.entitlements.resolveForProduct(organizationId, input.productCode as ProductCode, confirmedAt, tx);
          if (!projection.modules.find((module) => module.code === 'INVENTORY')?.allowed) {
            throw new ForbiddenException('Inventory is not enabled for this product');
          }
        }
        const total = prepared.reduce((sum, line) => sum.add(line.grossAmount), new Decimal(0)).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
        if (total.lte(0) || total.gte(MAX_MONEY)) throw new UnprocessableEntityException('POS sale total is outside supported monetary range');
        if (tendered.lt(total)) throw new BadRequestException('Cash tender is less than the amount due');
        const changeDue = tendered.sub(total).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);

        const documents = await this.sales.createConfirmedDocuments(tx, principal, {
          organizationId, establishmentId: input.establishmentId, productCode: input.productCode, partyId: input.partyId ?? null,
          currency, idempotencyKey: keyToken, lines: prepared, occurredAt: confirmedAt,
        }, context);
        if (!documents.totalGross.eq(total)) throw new ConflictException('Canonical Sales totals differ from the accepted C3 quotes');
        const payment = await this.sales.recordPosCashPayment(tx, principal, {
          organizationId, establishmentId: input.establishmentId, productCode: input.productCode,
          invoiceId: documents.invoiceId, amount: total, currency, idempotencyKey: keyToken, occurredAt: confirmedAt,
        }, context);

        const posSaleId = randomUUID();
        await tx.posSale.create({ data: {
          id: posSaleId, organizationId, establishmentId: input.establishmentId, productCode: input.productCode,
          terminalId: terminal.id, cashSessionId: session.id, createdByUserId: principal.userId,
          salesOrderId: documents.salesOrderId, invoiceId: documents.invoiceId, paymentRecordId: payment.paymentRecordId,
          currency, amountTendered: tendered, amountApplied: total, changeDue, idempotencyKey: keyToken,
          inputHash, confirmedAt, sellerNameSnapshot, establishmentNameSnapshot,
        } });
        const posLineIds = prepared.map(() => randomUUID());
        await tx.posSaleLine.createMany({ data: prepared.map((line, index) => ({
          id: posLineIds[index]!, organizationId, productCode: input.productCode, posSaleId,
          salesOrderId: documents.salesOrderId, invoiceId: documents.invoiceId, lineIndex: index + 1,
          pricingQuoteId: line.pricingQuoteId, salesOrderLineId: documents.lines[index]!.salesOrderLineId,
          invoiceLineId: documents.lines[index]!.invoiceLineId,
        })) });
        await tx.posSaleTender.create({ data: {
          id: randomUUID(), organizationId, productCode: input.productCode, posSaleId, method: 'CASH', currency,
          amountTendered: tendered, amountApplied: total, changeDue,
        } });

        const cashMovement = await this.cashMovements.recordPosSaleReceipt(tx, principal, {
          organizationId, establishmentId: input.establishmentId, productCode, cashAccountId: cashAccount.id,
          cashSessionId: session.id, posSaleId, paymentRecordId: payment.paymentRecordId, currency, amountApplied: total,
        }, context);

        const inventoryMovementIds: string[] = [];
        const stockLines = prepared.map((line, index) => ({ line, index }))
          .filter(({ line }) => line.itemTrackInventory)
          .sort((left, right) => `${left.line.inventoryWarehouseId}:${left.line.itemId}`.localeCompare(`${right.line.inventoryWarehouseId}:${right.line.itemId}`));
        for (const { line, index } of stockLines) {
          const movement = await this.inventoryMovements.consumeForPosSale(tx, principal, {
            organizationId, establishmentId: input.establishmentId, productCode, warehouseId: line.inventoryWarehouseId!,
            itemId: line.itemId, quantity: line.normalizedQuantity, posSaleId, posSaleLineId: posLineIds[index]!,
            salesOrderId: documents.salesOrderId, salesOrderLineId: documents.lines[index]!.salesOrderLineId,
          }, context);
          inventoryMovementIds.push(movement.id);
        }

        await tx.auditEvent.create({ data: {
          id: randomUUID(), action: 'POS_SALE_CONFIRMED', actorUserId: principal.userId, organizationId,
          establishmentId: input.establishmentId, targetType: 'PosSale', targetId: posSaleId,
          requestId: context.requestId, correlationId: context.correlationId,
          metadataJson: {
            productCode, salesOrderId: documents.salesOrderId, invoiceId: documents.invoiceId,
            paymentRecordId: payment.paymentRecordId, cashMovementId: cashMovement.id,
            inventoryMovementIds, lineCount: prepared.length, currency,
            amountDue: total.toFixed(4), amountTendered: tendered.toFixed(4), changeDue: changeDue.toFixed(4), inputHash,
          },
        } });
        await this.outbox.enqueue(tx, createDomainEvent({
          eventType: 'pos.sale.confirmed.v1', eventVersion: 1, occurredAt: confirmedAt.toISOString(),
          actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'PosSale', id: posSaleId },
          organizationId, establishmentId: input.establishmentId, productCode, correlationId: context.correlationId, requestId: context.requestId,
          dataClassification: 'CONFIDENTIAL', purpose: 'pos-sale-confirmation',
          payload: { posSaleId, productCode, salesOrderId: documents.salesOrderId, invoiceId: documents.invoiceId,
            paymentRecordId: payment.paymentRecordId, cashMovementId: cashMovement.id, inventoryMovementIds,
            lineCount: prepared.length, currency, amountDue: total.toFixed(4), inputHash },
        }));
        return { replayed: false, sale: await this.saleResponse(tx, organizationId, input.productCode, posSaleId) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
      return result;
    } catch (error) {
      if (this.isUniqueViolation(error)) {
        const replay = await this.tryResolveConcurrentReplay(principal, organizationId, productCode, keyToken, inputHash);
        if (replay) return { replayed: true, sale: replay };
        throw error;
      }
      if (this.isSerializationConflict(error)) {
        const replay = await this.tryResolveConcurrentReplay(
          principal, organizationId, productCode, keyToken, inputHash,
        );
        if (replay) return { replayed: true, sale: replay };
        throw new ConflictException('POS sale conflicted with a concurrent transaction; retry with the same idempotency key');
      }
      throw error;
    }
  }

  async refund(
    principal: AuthPrincipal,
    organizationId: string,
    posSaleId: string,
    input: RefundPosSaleDto,
    rawIdempotencyKey?: string,
  ): Promise<{ replayed: boolean; refund: Record<string, unknown> }> {
    const key = this.idempotencyKey(rawIdempotencyKey);
    const reason = input.reason.trim();
    if (reason.length < 3 || reason.length > 500) throw new BadRequestException('Refund reason must contain 3 to 500 characters');
    const restockIds = [...input.restockSaleLineIds].sort();
    if (new Set(restockIds).size !== restockIds.length) throw new BadRequestException('A POS sale line may appear only once in restockSaleLineIds');
    await this.authorization.requireMembership(principal, organizationId);
    const candidate = await this.prisma.posSale.findFirst({ where: { id: posSaleId, organizationId },
      select: { productCode: true, establishmentId: true } });
    if (!candidate || !isProductCode(candidate.productCode)) throw new NotFoundException('POS sale not found');
    const productCode = candidate.productCode;
    const keyToken = this.hash(`${organizationId}:${productCode}:${principal.userId}:POS_SALE_REFUND:${key}`);
    const inputHash = this.hash(JSON.stringify({ operation: 'POS_SALE_REFUND', posSaleId, cashSessionId: input.cashSessionId,
      reason, restockSaleLineIds: restockIds }));
    const ambient = currentEventContext();
    const context: EventContext = ambient?.requestId
      ? { requestId: ambient.requestId, correlationId: ambient.correlationId }
      : createRequestContext();

    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const auth = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:refund:request');
        await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:refund:approve');
        await this.authorization.assertEstablishmentInTransaction(tx, auth, candidate.establishmentId);

        const replay = await tx.posRefund.findFirst({ where: { organizationId, productCode, idempotencyKey: keyToken },
          select: { id: true, posSaleId: true, createdByUserId: true, inputHash: true, establishmentId: true } });
        if (replay) {
          if (replay.createdByUserId !== principal.userId || replay.posSaleId !== posSaleId || replay.inputHash !== inputHash) {
            throw new ConflictException('Idempotency-Key was already used with a different POS refund command');
          }
          await this.authorization.assertEstablishmentInTransaction(tx, auth, replay.establishmentId);
          return { replayed: true, refund: await this.refundResponse(tx, organizationId, productCode, replay.id) };
        }
        if (await tx.posRefund.findFirst({ where: { organizationId, productCode, posSaleId }, select: { id: true } })) {
          throw new ConflictException('POS sale has already been fully refunded');
        }

        const sessionCandidate = await tx.cashSession.findFirst({ where: { id: input.cashSessionId, organizationId },
          select: { cashAccountId: true, terminalId: true, establishmentId: true, productCode: true, currency: true, operatorUserId: true } });
        if (!sessionCandidate) throw new NotFoundException('POS refund cash session not found');
        if (sessionCandidate.establishmentId !== candidate.establishmentId || sessionCandidate.productCode !== productCode) {
          throw new ConflictException('POS refund cash session is outside the sale establishment or product');
        }
        // Preserve the account -> terminal -> session order used by POS sale and session-close commands.
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_accounts" WHERE id = ${sessionCandidate.cashAccountId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "pos_terminals" WHERE id = ${sessionCandidate.terminalId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "cash_sessions" WHERE id = ${input.cashSessionId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
        await tx.$queryRaw(Prisma.sql`SELECT id FROM "pos_sales" WHERE id = ${posSaleId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);

        const [session, terminal, account, sale] = await Promise.all([
          tx.cashSession.findFirst({ where: { id: input.cashSessionId, organizationId }, select: { id: true, establishmentId: true,
            productCode: true, terminalId: true, cashAccountId: true, operatorUserId: true, currency: true, status: true } }),
          tx.posTerminal.findFirst({ where: { id: sessionCandidate.terminalId, organizationId }, select: { id: true, establishmentId: true, productCode: true, status: true } }),
          tx.cashAccount.findFirst({ where: { id: sessionCandidate.cashAccountId, organizationId }, select: { id: true, establishmentId: true, currency: true, status: true } }),
          tx.posSale.findFirst({ where: { id: posSaleId, organizationId, productCode }, select: { id: true, establishmentId: true,
            invoiceId: true, paymentRecordId: true, amountApplied: true, currency: true, lines: { select: { id: true,
              invoiceLine: { select: { quantity: true } }, inventoryMovement: { select: { id: true } } }, orderBy: { lineIndex: 'asc' } } } }),
        ]);
        if (!session || !terminal || !account || !sale) throw new NotFoundException('POS sale, terminal, session, or cash account not found');
        if (session.operatorUserId !== principal.userId) throw new ForbiddenException('Only the active refund-session operator may refund a POS sale');
        if (session.status !== 'OPEN' || terminal.status !== 'ACTIVE' || account.status !== 'ACTIVE') {
          throw new ConflictException('POS refund requires an active terminal, cash account, and open session');
        }
        if (session.terminalId !== terminal.id || terminal.establishmentId !== sale.establishmentId || terminal.productCode !== productCode
          || session.establishmentId !== sale.establishmentId || session.productCode !== productCode || account.establishmentId !== sale.establishmentId
          || session.cashAccountId !== account.id || account.currency.trim() !== sale.currency.trim() || session.currency.trim() !== sale.currency.trim()) {
          throw new ConflictException('POS refund terminal, account, session, and original sale scopes do not match');
        }
        if (sale.establishmentId !== candidate.establishmentId || sale.lines.length === 0 || !sale.amountApplied.isFinite() || sale.amountApplied.lte(0)) {
          throw new ConflictException('POS sale is not eligible for a full refund');
        }
        const saleLineIds = new Set(sale.lines.map((line) => line.id));
        for (const lineId of restockIds) {
          const line = sale.lines.find((item) => item.id === lineId);
          if (!line) throw new BadRequestException('restockSaleLineIds must reference lines of the target POS sale');
          if (!line.inventoryMovement) throw new BadRequestException('A non-stock POS sale line cannot be restocked');
        }
        if (saleLineIds.size !== sale.lines.length) throw new ConflictException('POS sale line graph is inconsistent');

        const refundedAt = new Date();
        const refundId = randomUUID();
        const reversal = await this.sales.reversePosCashPayment(tx, principal, {
          organizationId, establishmentId: sale.establishmentId, productCode, invoiceId: sale.invoiceId,
          paymentRecordId: sale.paymentRecordId, refundId, idempotencyKey: `pos-refund:${keyToken}`, occurredAt: refundedAt,
        }, context);
        if (!reversal.amount.eq(sale.amountApplied) || reversal.currency !== sale.currency.trim()) {
          throw new ConflictException('Canonical payment reversal differs from the POS sale snapshot');
        }
        const cash = await this.cashMovements.recordPosSaleRefund(tx, principal, {
          organizationId, establishmentId: sale.establishmentId, productCode, cashAccountId: account.id, cashSessionId: session.id,
          originalPaymentRecordId: sale.paymentRecordId, reversalPaymentRecordId: reversal.reversalPaymentRecordId,
          amount: reversal.amount, currency: reversal.currency,
        }, context);
        const restocked = new Map<string, string>();
        for (const lineId of restockIds) {
          const movement = await this.inventoryMovements.restockForPosRefund(tx, principal, {
            organizationId, establishmentId: sale.establishmentId, productCode, posSaleId, posSaleLineId: lineId, refundId,
          }, context);
          restocked.set(lineId, movement.id);
        }
        await tx.posRefund.create({ data: { id: refundId, organizationId, establishmentId: sale.establishmentId, productCode,
          posSaleId, invoiceId: sale.invoiceId, cashSessionId: session.id, cashAccountId: account.id,
          originalPaymentRecordId: sale.paymentRecordId, reversalPaymentRecordId: reversal.reversalPaymentRecordId,
          cashMovementId: cash.id, createdByUserId: principal.userId, amount: sale.amountApplied, currency: sale.currency,
          reason, idempotencyKey: keyToken, inputHash, refundedAt } });
        await tx.posRefundLine.createMany({ data: sale.lines.map((line) => ({ id: randomUUID(), organizationId, productCode,
          posRefundId: refundId, posSaleLineId: line.id, inventoryMovementId: restocked.get(line.id) ?? null,
          disposition: line.inventoryMovement ? (restocked.has(line.id) ? 'RESTOCKED' : 'NOT_RESTOCKED') : 'NOT_APPLICABLE',
          quantity: line.invoiceLine.quantity })) });
        await tx.auditEvent.create({ data: { id: randomUUID(), action: 'POS_SALE_REFUNDED', actorUserId: principal.userId,
          organizationId, establishmentId: sale.establishmentId, targetType: 'PosSale', targetId: posSaleId,
          requestId: context.requestId, correlationId: context.correlationId, metadataJson: { refundId,
            reversalPaymentRecordId: reversal.reversalPaymentRecordId, cashMovementId: cash.id, amount: sale.amountApplied.toFixed(4),
            currency: sale.currency.trim(), restockedLineCount: restocked.size, reason } } });
        await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'pos.sale.refunded.v1', eventVersion: 1,
          occurredAt: refundedAt.toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'PosSale', id: posSaleId },
          organizationId, establishmentId: sale.establishmentId, productCode, correlationId: context.correlationId, requestId: context.requestId,
          dataClassification: 'CONFIDENTIAL', purpose: 'pos-sale-refund', payload: { refundId, posSaleId, productCode,
            invoiceId: sale.invoiceId, originalPaymentRecordId: sale.paymentRecordId,
            reversalPaymentRecordId: reversal.reversalPaymentRecordId, cashMovementId: cash.id, cashSessionId: session.id,
            amount: sale.amountApplied.toFixed(4), currency: sale.currency.trim(), restockedLineCount: restocked.size } }));
        return { replayed: false, refund: await this.refundResponse(tx, organizationId, productCode, refundId) };
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable, timeout: 30_000 });
      return result;
    } catch (error) {
      if (this.isUniqueViolation(error) || this.isSerializationConflict(error)) {
        const replay = await this.resolveRefundReplay(principal, organizationId, productCode, posSaleId, keyToken, inputHash, candidate.establishmentId);
        if (replay) return { replayed: true, refund: replay };
        if (await this.prisma.posRefund.findFirst({ where: { organizationId, productCode, posSaleId }, select: { id: true } })) {
          throw new ConflictException('POS sale has already been refunded');
        }
        if (this.isSerializationConflict(error)) throw new ConflictException('POS refund conflicted with a concurrent financial transaction; retry with the same idempotency key');
      }
      throw error;
    }
  }

  private prepareLine(quote: PosConsumablePricingQuote, warehouseId: string | null, currencyDigits: number): PreparedLine {
    const snapshot = this.record(quote.snapshotJson, 'pricing snapshot');
    const normalized = this.record(snapshot.quantityNormalized, 'normalized quantity');
    const quantity = this.decimal(normalized.amount, 'normalized quantity');
    if (quantity.lte(0) || quantity.decimalPlaces() > 6 || quantity.gte('1000000000000')) {
      throw new UnprocessableEntityException('Quoted quantity cannot be represented by the Sales and Inventory ledgers');
    }
    const sourceCurrency = this.string(snapshot.sourceCurrency, 'source currency');
    const targetCurrency = this.string(snapshot.targetCurrency, 'target currency');
    if (!/^[A-Z]{3}$/.test(targetCurrency)) throw new UnprocessableEntityException('Pricing quote currency snapshot is invalid');
    const fx = snapshot.fx === null ? null : this.record(snapshot.fx, 'FX snapshot');
    if ((sourceCurrency === targetCurrency && fx !== null)
      || (sourceCurrency !== targetCurrency && (!fx || fx.baseCurrency !== sourceCurrency || fx.quoteCurrency !== targetCurrency))) {
      throw new UnprocessableEntityException('Pricing quote does not contain a valid directed FX snapshot');
    }
    const rate = fx ? this.decimal(fx.appliedRate, 'FX rate') : new Decimal(1);
    if (rate.lte(0)) throw new UnprocessableEntityException('Pricing quote FX rate is invalid');
    const gross = this.exactCurrencyAmount(this.decimal(snapshot.targetTotal, 'target total'), currencyDigits, 'target total');
    const sourceSubtotal = this.decimal(snapshot.subtotal, 'source subtotal');
    const subtotal = this.exactCurrencyAmount(sourceSubtotal.mul(rate), currencyDigits, 'target subtotal');
    const taxLines = Array.isArray(snapshot.taxLines) ? snapshot.taxLines.map((line) => this.record(line, 'tax line')) : [];
    const taxCurrency = this.string(snapshot.taxCalculationCurrency ?? 'SOURCE', 'tax calculation currency');
    let net: Prisma.Decimal;
    if (taxCurrency === 'TARGET') {
      const targetTax = taxLines.reduce((sum, line) => {
        if (line.currencyCode !== targetCurrency) throw new UnprocessableEntityException('Pricing quote tax currency does not match its settlement currency');
        return sum.add(this.decimal(line.amount, 'target tax amount'));
      }, new Decimal(0));
      net = gross.sub(targetTax);
    } else if (taxCurrency === 'SOURCE') {
      net = this.exactCurrencyAmount(this.decimal(snapshot.netAmount, 'source net amount').mul(rate), currencyDigits, 'target net amount');
    } else {
      throw new UnprocessableEntityException('Pricing quote tax calculation currency is unsupported');
    }
    const tax = gross.sub(net);
    const discount = subtotal.sub(net);
    if (net.lte(0) || tax.isNegative() || discount.isNegative() || !net.add(tax).eq(gross)) {
      throw new UnprocessableEntityException('Pricing quote totals cannot be represented consistently by the Sales ledger');
    }
    const unitPrice = this.exactScale(subtotal.div(quantity), 4, 'unit price');
    if (!quantity.mul(unitPrice).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).eq(subtotal)) {
      throw new UnprocessableEntityException('Pricing quote unit price exceeds Sales ledger precision');
    }
    const discountAmount = quantity.mul(unitPrice).sub(net).toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
    const effectiveTaxRate = tax.isZero() ? new Decimal(0) : this.exactScale(tax.mul(100).div(net), 4, 'effective tax rate');
    if (!net.mul(effectiveTaxRate).div(100).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).eq(tax)) {
      throw new UnprocessableEntityException('Pricing quote tax cannot be represented by the legacy Sales line contract');
    }
    const taxMode: TaxMode = tax.isZero() && taxLines.length === 0 ? 'NOT_APPLICABLE' : 'EXCLUSIVE';
    const taxCodeSnapshot = taxLines.length
      ? taxLines.map((line) => `${this.string(line.code, 'tax code')}@${this.versionString(line.version)}`).join(',')
      : null;
    if (taxCodeSnapshot !== null && taxCodeSnapshot.length > 80) {
      throw new UnprocessableEntityException('Pricing quote tax provenance exceeds the Sales snapshot field limit');
    }
    if (quote.item.trackInventory && !warehouseId) throw new BadRequestException('A warehouse is required for an inventory-tracked POS item');
    if (!quote.item.trackInventory && warehouseId) throw new BadRequestException('A warehouse cannot be supplied for an item that is not inventory-tracked');
    const normalizedUnit = this.string(normalized.baseUnitCode, 'normalized base unit');
    if (quote.item.trackInventory && quote.item.unit.trim().toUpperCase() !== normalizedUnit) {
      throw new UnprocessableEntityException('Inventory item unit differs from the normalized C3 measure; no implicit unit conversion is permitted');
    }
    const line: PosSalesLineSnapshot = {
      pricingQuoteId: quote.id, warehouseId, itemId: quote.item.id, itemNameSnapshot: quote.item.name,
      itemSkuSnapshot: quote.item.sku, descriptionSnapshot: quote.item.description ?? '', unitSnapshot: normalizedUnit,
      quantity: quantity.toFixed(6), unitPrice: unitPrice.toFixed(4), discountAmount: discountAmount.toFixed(4),
      taxMode, taxCodeSnapshot, taxRate: effectiveTaxRate.toFixed(4), netAmount: net.toFixed(4),
      taxAmount: tax.toFixed(4), grossAmount: gross.toFixed(4),
    };
    return { ...line, itemTrackInventory: quote.item.trackInventory, normalizedQuantity: quantity.toFixed(6), inventoryWarehouseId: warehouseId, targetCurrency };
  }

  private exactCurrencyAmount(value: Prisma.Decimal, digits: number, label: string): Prisma.Decimal {
    if (!value.isFinite() || digits < 0 || digits > 4) throw new UnprocessableEntityException(`${label} is outside supported currency precision`);
    const rounded = value.toDecimalPlaces(digits, Decimal.ROUND_HALF_UP);
    if (!rounded.eq(value)) throw new UnprocessableEntityException(`${label} cannot be represented exactly in the settlement currency`);
    return this.exactScale(rounded, 4, label);
  }

  private exactScale(value: Prisma.Decimal, digits: number, label: string): Prisma.Decimal {
    if (!value.isFinite() || value.isNegative() || value.gte(MAX_MONEY)) throw new UnprocessableEntityException(`${label} is outside the supported range`);
    const rounded = value.toDecimalPlaces(digits, Decimal.ROUND_HALF_UP);
    if (!rounded.eq(value)) throw new UnprocessableEntityException(`${label} exceeds the supported decimal precision`);
    return rounded;
  }

  private async saleResponse(tx: Prisma.TransactionClient, organizationId: string, productCode: string, id: string): Promise<Record<string, unknown>> {
    const row = await tx.posSale.findFirst({
      where: { id, organizationId, productCode },
      include: {
        salesOrder: { select: { number: true, totalNet: true, totalTax: true, totalGross: true } },
        invoice: { select: { number: true } },
        cashPaymentMovement: { select: { id: true } },
        lines: { select: { id: true }, orderBy: { lineIndex: 'asc' } },
      },
    });
    if (!row) throw new NotFoundException('POS sale not found');
    if (!row.cashPaymentMovement) throw new ConflictException('Confirmed cash POS sale is missing its canonical cash movement');
    return {
      id: row.id, status: 'CONFIRMED', organizationId: row.organizationId, establishmentId: row.establishmentId,
      productCode: row.productCode, terminalId: row.terminalId, cashSessionId: row.cashSessionId,
      salesOrderId: row.salesOrderId, salesOrderNumber: row.salesOrder.number, invoiceId: row.invoiceId,
      invoiceNumber: row.invoice.number, paymentRecordId: row.paymentRecordId,
      cashMovementId: row.cashPaymentMovement.id, posSaleLineIds: row.lines.map((line) => line.id),
      currency: row.currency.trim(), amountNet: row.salesOrder.totalNet.toFixed(4),
      amountTax: row.salesOrder.totalTax.toFixed(4), amountDue: row.salesOrder.totalGross.toFixed(4),
      amountTendered: row.amountTendered.toFixed(4), amountApplied: row.amountApplied.toFixed(4),
      changeDue: row.changeDue.toFixed(4), confirmedAt: row.confirmedAt.toISOString(),
    };
  }

  private serializeSaleRead(row: Prisma.PosSaleGetPayload<{ select: typeof posSaleReadSelect }>): Record<string, unknown> {
    const refund = row.refunds[0] ?? null;
    const structurallyEligible = Boolean(row.cashPaymentMovement) && row.amountApplied.isFinite() && row.amountApplied.gt(0) && row.lines.length > 0;
    return {
      id: row.id, status: 'CONFIRMED', organizationId: row.organizationId, establishmentId: row.establishmentId, productCode: row.productCode,
      terminalId: row.terminalId, cashSessionId: row.cashSessionId, salesOrderId: row.salesOrderId,
      salesOrderNumber: row.salesOrder.number, invoiceId: row.invoiceId, invoiceNumber: row.invoice.number,
      paymentRecordId: row.paymentRecordId, cashMovementId: row.cashPaymentMovement?.id ?? null,
      posSaleLineIds: row.lines.map((line) => line.id),
      lines: row.lines.map((line) => ({ id: line.id, lineIndex: line.lineIndex, descriptionSnapshot: line.invoiceLine.descriptionSnapshot ?? line.invoiceLine.itemNameSnapshot, quantity: line.invoiceLine.quantity.toFixed(6), unitSnapshot: line.invoiceLine.unitSnapshot, inventoryMovementId: line.inventoryMovement?.id ?? null, restockEligible: Boolean(line.inventoryMovement) })),
      currency: row.currency.trim(), amountNet: row.salesOrder.totalNet.toFixed(4), amountTax: row.salesOrder.totalTax.toFixed(4),
      amountDue: row.salesOrder.totalGross.toFixed(4), amountTendered: row.amountTendered.toFixed(4),
      amountApplied: row.amountApplied.toFixed(4), changeDue: row.changeDue.toFixed(4), confirmedAt: row.confirmedAt.toISOString(),
      refundStatus: refund ? 'REFUNDED' : structurallyEligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE', refundId: refund?.id ?? null, refundedAt: refund?.refundedAt.toISOString() ?? null,
    };
  }

  private encodeReadCursor(cursor: PosSaleReadCursor): string {
    return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
  }

  private decodeReadCursor(value: string, organizationId: string, productCode: string, establishmentId?: string, refundStatus?: 'ELIGIBLE' | 'REFUNDED', q?: string): PosSaleReadCursor {
    try {
      const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<PosSaleReadCursor>;
      if (parsed.organizationId !== organizationId || parsed.productCode !== productCode
        || parsed.establishmentId !== establishmentId || parsed.refundStatus !== refundStatus || parsed.q !== q || typeof parsed.confirmedAt !== 'string'
        || typeof parsed.id !== 'string' || !parsed.id.length || Number.isNaN(Date.parse(parsed.confirmedAt))) {
        throw new Error('invalid cursor');
      }
      return parsed as PosSaleReadCursor;
    } catch {
      throw new BadRequestException('POS sale cursor is invalid');
    }
  }

  private async refundResponse(tx: Prisma.TransactionClient, organizationId: string, productCode: string, id: string): Promise<Record<string, unknown>> {
    const row = await tx.posRefund.findFirst({ where: { id, organizationId, productCode }, select: { id: true, posSaleId: true,
      invoiceId: true, cashSessionId: true, reversalPaymentRecordId: true, cashMovementId: true, amount: true, currency: true,
      reason: true, refundedAt: true, lines: { select: { posSaleLineId: true, disposition: true, quantity: true, inventoryMovementId: true }, orderBy: { posSaleLineId: 'asc' } } } });
    if (!row) throw new NotFoundException('POS refund not found');
    return { id: row.id, status: 'REFUNDED', posSaleId: row.posSaleId, invoiceId: row.invoiceId,
      cashSessionId: row.cashSessionId, reversalPaymentRecordId: row.reversalPaymentRecordId, cashMovementId: row.cashMovementId,
      amount: row.amount.toFixed(4), currency: row.currency.trim(), reason: row.reason, refundedAt: row.refundedAt.toISOString(),
      lines: row.lines.map((line) => ({ posSaleLineId: line.posSaleLineId, disposition: line.disposition,
        quantity: line.quantity.toFixed(6), inventoryMovementId: line.inventoryMovementId })) };
  }

  private async resolveRefundReplay(principal: AuthPrincipal, organizationId: string, productCode: ProductCode, posSaleId: string,
    keyToken: string, inputHash: string, establishmentId: string): Promise<Record<string, unknown> | null> {
    return this.prisma.$transaction(async (tx) => {
      const auth = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:refund:request');
      await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:refund:approve');
      await this.authorization.assertEstablishmentInTransaction(tx, auth, establishmentId);
      const row = await tx.posRefund.findFirst({ where: { organizationId, productCode, idempotencyKey: keyToken },
        select: { id: true, posSaleId: true, createdByUserId: true, inputHash: true, establishmentId: true } });
      if (!row) return null;
      if (row.createdByUserId !== principal.userId || row.posSaleId !== posSaleId || row.inputHash !== inputHash) {
        throw new ConflictException('Concurrent POS refund did not produce an identical authorized result');
      }
      await this.authorization.assertEstablishmentInTransaction(tx, auth, row.establishmentId);
      return this.refundResponse(tx, organizationId, productCode, row.id);
    });
  }

  private async tryResolveConcurrentReplay(principal: AuthPrincipal, organizationId: string, productCode: ProductCode, keyToken: string, inputHash: string): Promise<Record<string, unknown> | null> {
    return this.prisma.$transaction(async (tx) => {
      const auth = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:sale:create');
      await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CASH', 'pos:tender:cash');
      const row = await tx.posSale.findFirst({ where: { organizationId, productCode, idempotencyKey: keyToken }, select: { id: true, createdByUserId: true, inputHash: true, establishmentId: true } });
      if (!row) return null;
      if (row.createdByUserId !== principal.userId || row.inputHash !== inputHash) throw new ConflictException('Concurrent POS sale did not produce an identical authorized result');
      await this.authorization.assertEstablishmentInTransaction(tx, auth, row.establishmentId);
      return this.saleResponse(tx, organizationId, productCode, row.id);
    });
  }

  private idempotencyKey(value?: string): string {
    if (!value?.trim() || value.length > 200 || /[\r\n]/.test(value)) throw new BadRequestException('Idempotency-Key is required and invalid');
    return value.trim();
  }

  private parsePositiveMoney(value: string, label: string): Prisma.Decimal {
    const result = this.decimal(value, label);
    if (result.lte(0) || result.gte(MAX_MONEY) || result.decimalPlaces() > 4) throw new BadRequestException(`${label} must be positive with at most four decimals`);
    return result;
  }

  private decimal(value: unknown, label: string): Prisma.Decimal {
    if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,14})(?:\.\d{1,18})?$/.test(value)) throw new UnprocessableEntityException(`${label} is invalid`);
    const result = new Decimal(value);
    if (!result.isFinite()) throw new UnprocessableEntityException(`${label} is invalid`);
    return result;
  }

  private record(value: unknown, label: string): Record<string, unknown> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new UnprocessableEntityException(`${label} is invalid`);
    return value as Record<string, unknown>;
  }

  private string(value: unknown, label: string): string {
    if (typeof value !== 'string' || !value.length) throw new UnprocessableEntityException(`${label} is invalid`);
    return value;
  }

  private versionString(value: unknown): string {
    if ((typeof value !== 'number' && typeof value !== 'string') || !/^\d+$/.test(String(value))) {
      throw new UnprocessableEntityException('Tax policy version is invalid');
    }
    return String(value);
  }

  private hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }

  private isUniqueViolation(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }

  private isSerializationConflict(error: unknown): boolean {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (error.code === 'P2034') return true;
    if (error.code !== 'P2010') return false;

    const adapterError = error.meta?.driverAdapterError;
    if (!adapterError || typeof adapterError !== 'object') return false;
    const cause = (adapterError as Record<string, unknown>).cause;
    if (!cause || typeof cause !== 'object') return false;
    const details = cause as Record<string, unknown>;
    return details.originalCode === '40001' && details.kind === 'TransactionWriteConflict';
  }
}
