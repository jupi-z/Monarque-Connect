import { createHash } from 'node:crypto';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildReceiptLayout, renderReceiptPdf, type CommercialReceiptSnapshotV1 } from '../../src/documents/commercial-receipt.renderer.js';

const sale: CommercialReceiptSnapshotV1 = {
  version: 1,
  sourceType: 'POS_SALE',
  sourceId: '10101010-1010-4010-8010-101010101010',
  organizationId: '20202020-2020-4020-8020-202020202020',
  establishmentId: '30303030-3030-4030-8030-303030303030',
  productCode: 'MONARQUE_CONNECT',
  sourceNumber: 'POS-2026-000001',
  invoiceNumber: 'INV-2026-000001',
  occurredAt: '2026-11-15T10:30:00.000Z',
  sellerName: 'Épicerie Étoile',
  establishmentName: 'Kinshasa — Gombe',
  currency: 'CDF',
  lines: [{ description: 'Café arabica — qualité supérieure', sku: 'CAF-1', quantity: '0.125000', unit: 'kg', unitPrice: '47200.0000', discountAmount: '0.0000', taxCode: null, taxRate: '0.0000', netAmount: '5900.0000', taxAmount: '0.0000', grossAmount: '5900.0000' }],
  totalNet: '5900.0000',
  totalTax: '0.0000',
  totalGross: '5900.0000',
  tender: { method: 'CASH', amountTendered: '10000.0000', amountApplied: '5900.0000', changeDue: '4100.0000' },
  refund: null,
};

describe('commercial receipt PDF renderer', () => {
  it.each([
    ['A4', 595.28],
    ['THERMAL_58', 164.41],
    ['THERMAL_80', 226.77],
  ] as const)('creates a valid deterministic %s PDF', async (format, expectedWidth) => {
    const first = await renderReceiptPdf(sale, format, 'fr-CD');
    const second = await renderReceiptPdf(structuredClone(sale), format, 'fr-CD');
    expect(Buffer.from(first.slice(0, 5)).toString()).toBe('%PDF-');
    expect(first.byteLength).toBeGreaterThan(500);
    expect(first.byteLength).toBeLessThan(4_000_000);
    expect(createHash('sha256').update(first).digest('hex')).toBe(createHash('sha256').update(second).digest('hex'));
    const document = await PDFDocument.load(first);
    expect(document.getPageCount()).toBeGreaterThan(0);
    expect(document.getPage(0)?.getSize().width).toBeCloseTo(expectedWidth, 1);
  });

  it('builds a localized sale layout using only the supplied monetary snapshot', () => {
    const layout = buildReceiptLayout(sale, 'THERMAL_58', 'fr-CD');
    const text = layout.map((line) => line.text).join('\n');
    expect(text).toContain('REÇU COMMERCIAL');
    expect(text).toContain('Épicerie Étoile');
    expect(text).toContain('0.125 kg');
    expect(text).toContain('5 900 CDF');
    expect(text).toContain('10 000 CDF');
    expect(text).toContain('4 100 CDF');
  });

  it('labels full refunds as compensating commercial receipts', () => {
    const refund: CommercialReceiptSnapshotV1 = {
      ...sale,
      sourceType: 'POS_REFUND',
      sourceId: '40404040-4040-4040-8040-404040404040',
      sourceNumber: 'REF-2026-000001',
      refund: { originalSaleNumber: sale.sourceNumber, reason: 'Retour complet', amount: '5900.0000' },
      tender: null,
    };
    const text = buildReceiptLayout(refund, 'A4', 'fr-CD').map((line) => line.text).join('\n');
    expect(text).toContain('REÇU DE REMBOURSEMENT');
    expect(text).toContain(sale.sourceNumber);
    expect(text).toContain('Retour complet');
    expect(text).toContain('5 900 CDF');
  });

  it('rejects unsafe snapshots and overlarge layouts', async () => {
    await expect(renderReceiptPdf({ ...sale, totalGross: 'NaN' }, 'A4', 'fr-CD')).rejects.toThrow(/snapshot/i);
    await expect(renderReceiptPdf({ ...sale, lines: Array.from({ length: 201 }, (_, index) => ({ ...sale.lines[0]!, description: `Line ${index}` })) }, 'A4', 'fr-CD')).rejects.toThrow(/line limit/i);
    await expect(renderReceiptPdf(sale, 'A4', 'en-US\n/../../x')).rejects.toThrow(/locale/i);
  });

  it('does not silently lose Unicode or change bytes when only the rendered content changes', async () => {
    const bytes = await renderReceiptPdf(sale, 'A4', 'fr-CD');
    const changed = await renderReceiptPdf({ ...sale, sellerName: 'Cafe Etoile' }, 'A4', 'fr-CD');
    expect(Buffer.from(bytes).includes(Buffer.from('/ToUnicode'))).toBe(true);
    expect(createHash('sha256').update(bytes).digest('hex')).not.toBe(createHash('sha256').update(changed).digest('hex'));
  });
});
