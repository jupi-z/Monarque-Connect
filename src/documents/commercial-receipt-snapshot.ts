import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import type { CommercialReceiptSnapshotV1 } from './commercial-receipt.renderer.js';

type Transaction = Prisma.TransactionClient;
const SALE_LINES = {
  orderBy: { lineIndex: 'asc' as const },
  select: { lineIndex: true, invoiceLine: { select: { lineIndex: true, itemNameSnapshot: true, itemSkuSnapshot: true, descriptionSnapshot: true, unitSnapshot: true, quantity: true, unitPrice: true, discountAmount: true, taxCodeSnapshot: true, taxRate: true, netAmount: true, taxAmount: true, grossAmount: true } } },
};

function decimal4(value: Prisma.Decimal): string { return value.toFixed(4); }
function quantity6(value: Prisma.Decimal): string { return value.toFixed(6); }

function mapLines(lines: Array<{ lineIndex: number; invoiceLine: { lineIndex: number; itemNameSnapshot: string; itemSkuSnapshot: string | null; descriptionSnapshot: string | null; unitSnapshot: string; quantity: Prisma.Decimal; unitPrice: Prisma.Decimal; discountAmount: Prisma.Decimal; taxCodeSnapshot: string | null; taxRate: Prisma.Decimal; netAmount: Prisma.Decimal; taxAmount: Prisma.Decimal; grossAmount: Prisma.Decimal } }>): CommercialReceiptSnapshotV1['lines'] {
  if (!lines.length || lines.some((line) => line.lineIndex !== line.invoiceLine.lineIndex)) throw new ConflictException('POS receipt line and invoice snapshots are inconsistent');
  return lines.map(({ invoiceLine }) => ({
    description: invoiceLine.descriptionSnapshot?.trim() || invoiceLine.itemNameSnapshot,
    sku: invoiceLine.itemSkuSnapshot,
    quantity: quantity6(invoiceLine.quantity),
    unit: invoiceLine.unitSnapshot,
    unitPrice: decimal4(invoiceLine.unitPrice),
    discountAmount: decimal4(invoiceLine.discountAmount),
    taxCode: invoiceLine.taxCodeSnapshot,
    taxRate: decimal4(invoiceLine.taxRate),
    netAmount: decimal4(invoiceLine.netAmount),
    taxAmount: decimal4(invoiceLine.taxAmount),
    grossAmount: decimal4(invoiceLine.grossAmount),
  }));
}

export async function buildSaleReceiptSnapshot(tx: Transaction, organizationId: string, posSaleId: string): Promise<CommercialReceiptSnapshotV1> {
  const sale = await tx.posSale.findFirst({
    where: { id: posSaleId, organizationId, productCode: 'MONARQUE_CONNECT' },
    select: {
      id: true, invoiceId: true, organizationId: true, establishmentId: true, productCode: true, currency: true, confirmedAt: true,
      sellerNameSnapshot: true, establishmentNameSnapshot: true, amountTendered: true, amountApplied: true, changeDue: true,
      invoice: { select: { id: true, number: true, status: true, issuedAt: true, currency: true, totalNet: true, totalTax: true, totalGross: true } },
      salesOrder: { select: { number: true, totalNet: true, totalTax: true, totalGross: true } },
      paymentRecord: { select: { status: true, amount: true, currency: true, invoiceId: true, reversals: { select: { status: true, amount: true, currency: true } } } },
      tender: { select: { method: true, currency: true, amountTendered: true, amountApplied: true, changeDue: true } },
      lines: SALE_LINES,
    },
  });
  if (!sale) throw new NotFoundException('POS sale not found');
  const paidOrReversed = (sale.invoice.status === 'PAID' && sale.paymentRecord.status === 'RECORDED' && sale.paymentRecord.reversals.length === 0)
    || (sale.invoice.status === 'ISSUED' && sale.paymentRecord.status === 'REVERSED' && sale.paymentRecord.reversals.length === 1
      && sale.paymentRecord.reversals[0]?.status === 'REVERSED' && sale.paymentRecord.reversals[0].currency === sale.currency
      && sale.paymentRecord.reversals[0].amount.eq(sale.invoice.totalGross));
  if (!paidOrReversed || !sale.invoice.issuedAt || sale.invoice.currency !== sale.currency || sale.paymentRecord.invoiceId !== sale.invoiceId || sale.paymentRecord.currency !== sale.currency || !sale.tender || sale.tender.method !== 'CASH' || sale.tender.currency !== sale.currency) {
    throw new ConflictException('POS sale is not a complete confirmed cash transaction');
  }
  if (!sale.sellerNameSnapshot?.trim() || !sale.establishmentNameSnapshot?.trim()) throw new ConflictException('Historical seller presentation snapshot is unavailable');
  if (!sale.salesOrder.totalNet.eq(sale.invoice.totalNet) || !sale.salesOrder.totalTax.eq(sale.invoice.totalTax) || !sale.salesOrder.totalGross.eq(sale.invoice.totalGross)
    || !sale.paymentRecord.amount.eq(sale.invoice.totalGross) || !sale.amountApplied.eq(sale.invoice.totalGross)
    || !sale.tender.amountTendered.eq(sale.amountTendered) || !sale.tender.amountApplied.eq(sale.amountApplied) || !sale.tender.changeDue.eq(sale.changeDue)) {
    throw new ConflictException('POS sale financial snapshots are inconsistent');
  }
  return {
    version: 1, sourceType: 'POS_SALE', sourceId: sale.id, organizationId: sale.organizationId, establishmentId: sale.establishmentId,
    productCode: 'MONARQUE_CONNECT', sourceNumber: `POS-${sale.salesOrder.number}`, invoiceNumber: sale.invoice.number,
    occurredAt: sale.confirmedAt.toISOString(), sellerName: sale.sellerNameSnapshot, establishmentName: sale.establishmentNameSnapshot,
    currency: sale.currency.trim().toUpperCase(), lines: mapLines(sale.lines), totalNet: decimal4(sale.invoice.totalNet), totalTax: decimal4(sale.invoice.totalTax), totalGross: decimal4(sale.invoice.totalGross),
    tender: { method: 'CASH', amountTendered: decimal4(sale.tender.amountTendered), amountApplied: decimal4(sale.tender.amountApplied), changeDue: decimal4(sale.tender.changeDue) }, refund: null,
  };
}

export async function buildRefundReceiptSnapshot(tx: Transaction, organizationId: string, posRefundId: string): Promise<CommercialReceiptSnapshotV1> {
  const refund = await tx.posRefund.findFirst({
    where: { id: posRefundId, organizationId, productCode: 'MONARQUE_CONNECT' },
    select: {
      id: true, amount: true, currency: true, reason: true, refundedAt: true,
      reversalPayment: { select: { status: true, amount: true, currency: true, invoiceId: true } },
      posSale: {
        select: {
          id: true, invoiceId: true, organizationId: true, establishmentId: true, productCode: true, currency: true, confirmedAt: true,
          sellerNameSnapshot: true, establishmentNameSnapshot: true, amountTendered: true, amountApplied: true, changeDue: true,
          invoice: { select: { id: true, number: true, status: true, issuedAt: true, currency: true, totalNet: true, totalTax: true, totalGross: true } },
          salesOrder: { select: { number: true, totalNet: true, totalTax: true, totalGross: true } },
          paymentRecord: { select: { status: true, amount: true, currency: true, invoiceId: true, reversals: { select: { status: true, amount: true, currency: true } } } },
          tender: { select: { method: true, currency: true, amountTendered: true, amountApplied: true, changeDue: true } },
          lines: SALE_LINES,
        },
      },
    },
  });
  if (!refund) throw new NotFoundException('POS refund not found');
  const sale = refund.posSale;
  if (!sale.sellerNameSnapshot?.trim() || !sale.establishmentNameSnapshot?.trim()) throw new ConflictException('Historical seller presentation snapshot is unavailable');
  if (!sale.invoice.issuedAt || sale.invoice.status !== 'ISSUED' || sale.paymentRecord.status !== 'REVERSED'
    || sale.paymentRecord.reversals.length !== 1 || sale.paymentRecord.invoiceId !== sale.invoice.id
    || !sale.tender || sale.tender.method !== 'CASH' || sale.tender.currency !== sale.currency
    || refund.currency !== sale.currency || refund.reversalPayment.status !== 'REVERSED' || refund.reversalPayment.currency !== sale.currency
    || refund.reversalPayment.invoiceId !== sale.invoice.id) {
    throw new ConflictException('POS refund source transaction is inconsistent');
  }
  if (!sale.invoice.totalGross.eq(refund.amount) || !refund.reversalPayment.amount.eq(refund.amount)) throw new ConflictException('Only the full cash refund receipt is supported');
  return {
    version: 1, sourceType: 'POS_REFUND', sourceId: refund.id, organizationId: sale.organizationId, establishmentId: sale.establishmentId,
    productCode: 'MONARQUE_CONNECT', sourceNumber: `REF-${refund.id.toUpperCase()}`, invoiceNumber: sale.invoice.number,
    occurredAt: refund.refundedAt.toISOString(), sellerName: sale.sellerNameSnapshot, establishmentName: sale.establishmentNameSnapshot,
    currency: refund.currency.trim().toUpperCase(), lines: mapLines(sale.lines), totalNet: decimal4(sale.invoice.totalNet), totalTax: decimal4(sale.invoice.totalTax), totalGross: decimal4(sale.invoice.totalGross),
    tender: null, refund: { originalSaleNumber: `POS-${sale.salesOrder.number}`, reason: refund.reason, amount: decimal4(refund.amount) },
  };
}
