import { randomUUID } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import { Prisma, type TaxMode } from '@prisma/client';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { NumberingService } from './numbering.service.js';
import { SalesDocumentType } from './sales.types.js';

export type PosSalesLineSnapshot = {
  pricingQuoteId: string;
  warehouseId: string | null;
  itemId: string;
  itemNameSnapshot: string;
  itemSkuSnapshot: string | null;
  descriptionSnapshot: string;
  unitSnapshot: string;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  taxMode: TaxMode;
  taxCodeSnapshot: string | null;
  taxRate: string;
  netAmount: string;
  taxAmount: string;
  grossAmount: string;
};

@Injectable()
export class PosSalesTransactionPort {
  private readonly numbering = new NumberingService();

  constructor(private readonly outbox: PrismaOutboxWriter) {}

  /** Creates the canonical SalesOrder and Invoice inside ConfirmPosSale's transaction. */
  async createConfirmedDocuments(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    input: {
      organizationId: string; establishmentId: string; productCode: string; partyId: string | null;
      currency: string; idempotencyKey: string; lines: PosSalesLineSnapshot[]; occurredAt: Date;
    },
    context: { requestId: string; correlationId: string },
  ): Promise<{ salesOrderId: string; salesOrderNumber: string; invoiceId: string; invoiceNumber: string; totalNet: Prisma.Decimal; totalTax: Prisma.Decimal; totalGross: Prisma.Decimal; lines: Array<{ salesOrderLineId: string; invoiceLineId: string }> }> {
    const orderId = randomUUID();
    const invoiceId = randomUUID();
    const year = input.occurredAt.getUTCFullYear();
    const orderNumber = await this.numbering.allocate(SalesDocumentType.SALES_ORDER, input.organizationId, year, tx);
    const invoiceNumber = await this.numbering.allocate(SalesDocumentType.INVOICE, input.organizationId, year, tx);
    const totalNet = this.sum(input.lines.map((line) => line.netAmount));
    const totalTax = this.sum(input.lines.map((line) => line.taxAmount));
    const totalGross = this.sum(input.lines.map((line) => line.grossAmount));
    if (totalGross.lte(0) || !totalNet.add(totalTax).eq(totalGross)) throw new ConflictException('POS quote totals are internally inconsistent');

    await tx.salesOrder.create({ data: {
      id: orderId, organizationId: input.organizationId, establishmentId: input.establishmentId, productCode: input.productCode,
      number: orderNumber, status: 'CONFIRMED', partyId: input.partyId, currency: input.currency,
      totalNet, totalTax, totalGross, idempotencyKey: null, createdByUserId: principal.userId,
    } });
    const orderLineIds = input.lines.map(() => randomUUID());
    await tx.salesOrderLine.createMany({ data: input.lines.map((line, index) => ({
      id: orderLineIds[index]!, organizationId: input.organizationId, salesOrderId: orderId, lineIndex: index + 1,
      ...this.documentLine(line),
    })) });
    await this.auditAndEvent(tx, {
      action: 'ORDER_STATUS_CHANGED', eventType: 'sales.order.confirmed.v1', aggregateType: 'SalesOrder', aggregateId: orderId,
      principal, organizationId: input.organizationId, establishmentId: input.establishmentId, context,
      payload: { salesOrderId: orderId, productCode: input.productCode, status: 'CONFIRMED', lineCount: input.lines.length },
      audit: { previousStatus: 'DRAFT', status: 'CONFIRMED', productCode: input.productCode, lineCount: input.lines.length }, purpose: 'sales-order',
    });

    await tx.invoice.create({ data: {
      id: invoiceId, organizationId: input.organizationId, establishmentId: input.establishmentId, productCode: input.productCode,
      number: invoiceNumber, status: 'ISSUED', partyId: input.partyId, sourceOrderId: orderId, currency: input.currency,
      issuedAt: input.occurredAt, totalNet, totalTax, totalGross, idempotencyKey: null, createdByUserId: principal.userId,
    } });
    const invoiceLineIds = input.lines.map(() => randomUUID());
    await tx.invoiceLine.createMany({ data: input.lines.map((line, index) => ({
      id: invoiceLineIds[index]!, organizationId: input.organizationId, invoiceId, lineIndex: index + 1,
      ...this.documentLine(line),
    })) });
    await this.auditAndEvent(tx, {
      action: 'INVOICE_CREATED', eventType: 'sales.invoice.issued.v1', aggregateType: 'Invoice', aggregateId: invoiceId,
      principal, organizationId: input.organizationId, establishmentId: input.establishmentId, context,
      payload: { invoiceId, salesOrderId: orderId, productCode: input.productCode, status: 'ISSUED', currency: input.currency },
      audit: { number: invoiceNumber, sourceOrderId: orderId, productCode: input.productCode, status: 'ISSUED' }, purpose: 'sales-invoice',
    });
    return {
      salesOrderId: orderId, salesOrderNumber: orderNumber, invoiceId, invoiceNumber, totalNet, totalTax, totalGross,
      lines: input.lines.map((_, index) => ({ salesOrderLineId: orderLineIds[index]!, invoiceLineId: invoiceLineIds[index]! })),
    };
  }

  /** Records the full cash settlement; PaymentRecord.invoiceId remains mandatory. */
  async recordPosCashPayment(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    input: { organizationId: string; establishmentId: string; productCode: string; invoiceId: string; amount: Prisma.Decimal; currency: string; idempotencyKey: string; occurredAt: Date },
    context: { requestId: string; correlationId: string },
  ): Promise<{ paymentRecordId: string }> {
    const invoice = await tx.invoice.findFirst({
      where: { id: input.invoiceId, organizationId: input.organizationId, productCode: input.productCode },
      select: { id: true, establishmentId: true, currency: true, totalGross: true, status: true },
    });
    if (!invoice || invoice.establishmentId !== input.establishmentId || invoice.currency.trim() !== input.currency || invoice.status !== 'ISSUED' || !invoice.totalGross.eq(input.amount)) {
      throw new ConflictException('POS invoice is not payable for the requested cash settlement');
    }
    const paymentRecordId = randomUUID();
    await tx.paymentRecord.create({ data: {
      id: paymentRecordId, organizationId: input.organizationId, establishmentId: input.establishmentId,
      productCode: input.productCode, invoiceId: input.invoiceId, amount: input.amount, currency: input.currency,
      methodCode: 'CASH', status: 'RECORDED', idempotencyKey: input.idempotencyKey,
      recordedAt: input.occurredAt, recordedByUserId: principal.userId,
    } });
    const updated = await tx.invoice.updateMany({
      where: { id: input.invoiceId, organizationId: input.organizationId, productCode: input.productCode, status: 'ISSUED' },
      data: { status: 'PAID' },
    });
    if (updated.count !== 1) throw new ConflictException('POS invoice changed while recording payment');
    await this.auditAndEvent(tx, {
      action: 'INVOICE_STATUS_CHANGED', eventType: 'sales.invoice.status_changed.v1', aggregateType: 'Invoice', aggregateId: input.invoiceId,
      principal, organizationId: input.organizationId, establishmentId: input.establishmentId, context,
      payload: { previousStatus: 'ISSUED', status: 'PAID', productCode: input.productCode },
      audit: { previousStatus: 'ISSUED', status: 'PAID', productCode: input.productCode }, purpose: 'sales-invoice',
    });
    await this.auditAndEvent(tx, {
      action: 'PAYMENT_RECORDED', eventType: 'sales.payment.recorded.v1', aggregateType: 'PaymentRecord', aggregateId: paymentRecordId,
      principal, organizationId: input.organizationId, establishmentId: input.establishmentId, context,
      payload: { paymentRecordId, invoiceId: input.invoiceId, productCode: input.productCode, amount: input.amount.toFixed(4), currency: input.currency },
      audit: { invoiceId: input.invoiceId, amount: input.amount.toFixed(4), currency: input.currency, methodCode: 'CASH' }, purpose: 'sales-payment',
    });
    return { paymentRecordId };
  }

  /** Full, append-linked reversal for the POS return command; the caller owns the transaction. */
  async reversePosCashPayment(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    input: { organizationId: string; establishmentId: string; productCode: string; invoiceId: string; paymentRecordId: string; refundId: string; idempotencyKey: string; occurredAt: Date },
    context: { requestId: string; correlationId: string },
  ): Promise<{ reversalPaymentRecordId: string; amount: Prisma.Decimal; currency: string }> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM "invoices" WHERE id = ${input.invoiceId}::uuid AND organization_id = ${input.organizationId}::uuid FOR UPDATE`);
    const invoice = await tx.invoice.findFirst({ where: { id: input.invoiceId, organizationId: input.organizationId, productCode: input.productCode },
      select: { id: true, establishmentId: true, totalGross: true, status: true } });
    const original = await tx.paymentRecord.findFirst({ where: { id: input.paymentRecordId, organizationId: input.organizationId,
      productCode: input.productCode, invoiceId: input.invoiceId }, select: { id: true, establishmentId: true, amount: true, currency: true,
        methodCode: true, status: true, reversalOfId: true } });
    if (!invoice || !original || invoice.establishmentId !== input.establishmentId || original.establishmentId !== input.establishmentId
      || invoice.status !== 'PAID' || original.status !== 'RECORDED' || original.reversalOfId !== null
      || original.methodCode !== 'CASH' || !original.amount.eq(invoice.totalGross)) {
      throw new ConflictException('POS refund requires the unreversed full cash payment for its paid invoice');
    }
    const previousReversal = await tx.paymentRecord.findFirst({ where: { organizationId: input.organizationId, productCode: input.productCode,
      reversalOfId: original.id }, select: { id: true } });
    if (previousReversal) throw new ConflictException('POS cash payment already has a reversal');
    const updated = await tx.paymentRecord.updateMany({ where: { id: original.id, organizationId: input.organizationId,
      productCode: input.productCode, status: 'RECORDED', reversalOfId: null }, data: { status: 'REVERSED', reversedAt: input.occurredAt } });
    if (updated.count !== 1) throw new ConflictException('POS cash payment changed concurrently');
    const reversalPaymentRecordId = randomUUID();
    await tx.paymentRecord.create({ data: { id: reversalPaymentRecordId, organizationId: input.organizationId,
      establishmentId: input.establishmentId, productCode: input.productCode, invoiceId: input.invoiceId, amount: original.amount,
      currency: original.currency, methodCode: 'REVERSAL', reference: `POS refund ${input.refundId}`, status: 'REVERSED',
      reversalOfId: original.id, idempotencyKey: input.idempotencyKey, recordedAt: input.occurredAt, reversedAt: input.occurredAt,
      recordedByUserId: principal.userId } });
    const remaining = await tx.paymentRecord.findMany({ where: { organizationId: input.organizationId, productCode: input.productCode,
      invoiceId: input.invoiceId, status: 'RECORDED', reversalOfId: null }, select: { amount: true } });
    const paid = remaining.reduce((sum, row) => sum.add(row.amount), new Prisma.Decimal(0)).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
    const nextStatus = paid.gte(invoice.totalGross) ? 'PAID' : paid.gt(0) ? 'PARTIALLY_PAID' : 'ISSUED';
    const invoiceUpdate = await tx.invoice.updateMany({ where: { id: invoice.id, organizationId: input.organizationId, productCode: input.productCode, status: 'PAID' }, data: { status: nextStatus } });
    if (invoiceUpdate.count !== 1) throw new ConflictException('POS invoice changed while recording refund');
    await this.auditAndEvent(tx, { action: 'PAYMENT_REVERSED', eventType: 'sales.payment.reversed', aggregateType: 'PaymentRecord',
      aggregateId: reversalPaymentRecordId, principal, organizationId: input.organizationId, establishmentId: input.establishmentId, context,
      payload: { invoiceId: input.invoiceId, paymentRecordId: reversalPaymentRecordId, reversalOfId: original.id,
        amount: original.amount.toFixed(4), currency: original.currency, status: 'REVERSED', reason: 'POS sale refund' },
      audit: { invoiceId: input.invoiceId, reversalOfId: original.id, amount: original.amount.toFixed(4), currency: original.currency,
        status: 'REVERSED', reason: 'POS sale refund' }, purpose: 'sales-payment' });
    if (nextStatus !== invoice.status) await this.auditAndEvent(tx, { action: 'INVOICE_STATUS_CHANGED', eventType: 'sales.invoice.status_changed',
      aggregateType: 'Invoice', aggregateId: invoice.id, principal, organizationId: input.organizationId, establishmentId: input.establishmentId,
      context, payload: { previousStatus: invoice.status, status: nextStatus }, audit: { previousStatus: invoice.status, status: nextStatus },
      purpose: 'sales-invoice' });
    return { reversalPaymentRecordId, amount: original.amount, currency: original.currency.trim() };
  }

  private sum(values: string[]): Prisma.Decimal {
    return values.reduce((total, value) => total.add(value), new Prisma.Decimal(0)).toDecimalPlaces(4, Prisma.Decimal.ROUND_HALF_UP);
  }

  private documentLine(line: PosSalesLineSnapshot): Omit<PosSalesLineSnapshot, 'pricingQuoteId' | 'warehouseId'> {
    return {
      itemId: line.itemId,
      itemNameSnapshot: line.itemNameSnapshot,
      itemSkuSnapshot: line.itemSkuSnapshot,
      descriptionSnapshot: line.descriptionSnapshot,
      unitSnapshot: line.unitSnapshot,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      discountAmount: line.discountAmount,
      taxMode: line.taxMode,
      taxCodeSnapshot: line.taxCodeSnapshot,
      taxRate: line.taxRate,
      netAmount: line.netAmount,
      taxAmount: line.taxAmount,
      grossAmount: line.grossAmount,
    };
  }

  private async auditAndEvent(
    tx: Prisma.TransactionClient,
    input: { action: 'ORDER_STATUS_CHANGED' | 'INVOICE_CREATED' | 'INVOICE_STATUS_CHANGED' | 'PAYMENT_RECORDED' | 'PAYMENT_REVERSED'; eventType: string; aggregateType: string; aggregateId: string; principal: AuthPrincipal; organizationId: string; establishmentId: string; context: { requestId: string; correlationId: string }; payload: Record<string, unknown>; audit: Record<string, unknown>; purpose: string },
  ): Promise<void> {
    await tx.auditEvent.create({ data: {
      id: randomUUID(), action: input.action, actorUserId: input.principal.userId, organizationId: input.organizationId,
      establishmentId: input.establishmentId, targetType: input.aggregateType, targetId: input.aggregateId,
      requestId: input.context.requestId, correlationId: input.context.correlationId,
      metadataJson: input.audit as Prisma.InputJsonValue,
    } });
    await this.outbox.enqueue(tx, createDomainEvent({
      eventType: input.eventType, eventVersion: 1, occurredAt: new Date().toISOString(),
      actor: { type: 'USER', id: input.principal.userId }, aggregate: { type: input.aggregateType, id: input.aggregateId },
      organizationId: input.organizationId, establishmentId: input.establishmentId,
      correlationId: input.context.correlationId, requestId: input.context.requestId,
      dataClassification: 'CONFIDENTIAL', purpose: input.purpose, payload: input.payload,
    }));
  }
}
