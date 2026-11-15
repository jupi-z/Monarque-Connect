import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { buildSaleReceiptSnapshot } from '../../src/documents/commercial-receipt-snapshot.js';

const organizationId = '20202020-2020-4020-8020-202020202020';
const saleId = '10101010-1010-4010-8010-101010101010';
const establishmentId = '30303030-3030-4030-8030-303030303030';

function saleRow(overrides: Record<string, unknown> = {}) {
  return {
    id: saleId, invoiceId: '40404040-4040-4040-8040-404040404040', organizationId, establishmentId,
    productCode: 'MONARQUE_CONNECT', currency: 'CDF', confirmedAt: new Date('2026-11-15T10:30:00.000Z'),
    sellerNameSnapshot: 'Épicerie Étoile', establishmentNameSnapshot: 'Kinshasa — Gombe',
    amountTendered: new Prisma.Decimal('10000'), amountApplied: new Prisma.Decimal('5900'), changeDue: new Prisma.Decimal('4100'),
    invoice: { id: '40404040-4040-4040-8040-404040404040', number: 'INV-1', status: 'PAID', issuedAt: new Date('2026-11-15T10:30:00.000Z'), currency: 'CDF', totalNet: new Prisma.Decimal('5900'), totalTax: new Prisma.Decimal('0'), totalGross: new Prisma.Decimal('5900') },
    salesOrder: { number: 'SO-1', totalNet: new Prisma.Decimal('5900'), totalTax: new Prisma.Decimal('0'), totalGross: new Prisma.Decimal('5900') },
    paymentRecord: { status: 'RECORDED', amount: new Prisma.Decimal('5900'), currency: 'CDF', invoiceId: '40404040-4040-4040-8040-404040404040', reversals: [] },
    tender: { method: 'CASH', currency: 'CDF', amountTendered: new Prisma.Decimal('10000'), amountApplied: new Prisma.Decimal('5900'), changeDue: new Prisma.Decimal('4100') },
    lines: [{ lineIndex: 1, invoiceLine: { lineIndex: 1, itemNameSnapshot: 'Café', itemSkuSnapshot: null, descriptionSnapshot: 'Café arabica', unitSnapshot: 'kg', quantity: new Prisma.Decimal('0.125'), unitPrice: new Prisma.Decimal('47200'), discountAmount: new Prisma.Decimal('0'), taxCodeSnapshot: null, taxRate: new Prisma.Decimal('0'), netAmount: new Prisma.Decimal('5900'), taxAmount: new Prisma.Decimal('0'), grossAmount: new Prisma.Decimal('5900') } }],
    ...overrides,
  };
}

function transactionWithSale(row: unknown): Prisma.TransactionClient {
  return { posSale: { findFirst: vi.fn().mockResolvedValue(row) } } as unknown as Prisma.TransactionClient;
}

describe('commercial receipt source snapshot', () => {
  it('maps immutable invoice lines and exact CASH tender without reading live catalogue data', async () => {
    const snapshot = await buildSaleReceiptSnapshot(transactionWithSale(saleRow()), organizationId, saleId);
    expect(snapshot).toMatchObject({
      sourceType: 'POS_SALE', organizationId, establishmentId, productCode: 'MONARQUE_CONNECT', currency: 'CDF',
      sellerName: 'Épicerie Étoile', establishmentName: 'Kinshasa — Gombe',
      lines: [{ description: 'Café arabica', quantity: '0.125000', unitPrice: '47200.0000', grossAmount: '5900.0000' }],
      totalGross: '5900.0000', tender: { amountTendered: '10000.0000', amountApplied: '5900.0000', changeDue: '4100.0000' },
    });
  });

  it('fails closed for unissued, unpaid, mismatched, or legacy presentation data', async () => {
    await expect(buildSaleReceiptSnapshot(transactionWithSale(saleRow({ sellerNameSnapshot: null })), organizationId, saleId)).rejects.toThrow(/presentation snapshot is unavailable/i);
    await expect(buildSaleReceiptSnapshot(transactionWithSale(saleRow({ invoice: { ...saleRow().invoice, status: 'DRAFT' } })), organizationId, saleId)).rejects.toThrow(/complete confirmed/i);
    await expect(buildSaleReceiptSnapshot(transactionWithSale(saleRow({ paymentRecord: { ...saleRow().paymentRecord, invoiceId: randomUUID() } })), organizationId, saleId)).rejects.toThrow(/complete confirmed/i);
    await expect(buildSaleReceiptSnapshot(transactionWithSale(null), organizationId, saleId)).rejects.toThrow(/not found/i);
  });
});

function randomUUID(): string { return '50505050-5050-4050-8050-505050505050'; }
