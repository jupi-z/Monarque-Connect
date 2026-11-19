import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import { PosSaleService } from '../../src/pos/pos-sale.service.js';
import type { PosSaleListQuery } from '../../src/pos/pos-sale-read.dto.js';

describe('PosSaleService read contract', () => {
  it('lists tenant-scoped sales with refund eligibility without exposing command or ledger secrets', async () => {
    const findMany = vi.fn().mockResolvedValue([{
      id: 'sale-1',
      organizationId: 'org-1',
      establishmentId: 'est-1',
      productCode: 'ZAMUREK',
      terminalId: 'terminal-1',
      cashSessionId: 'session-1',
      salesOrderId: 'order-1',
      invoiceId: 'invoice-1',
      paymentRecordId: 'payment-1',
      currency: 'CDF ',
      amountTendered: new Prisma.Decimal('120.0000'),
      amountApplied: new Prisma.Decimal('100.0000'),
      changeDue: new Prisma.Decimal('20.0000'),
      confirmedAt: new Date('2026-11-19T10:00:00.000Z'),
      salesOrder: {
        number: 'SO-0001',
        totalNet: new Prisma.Decimal('80.0000'),
        totalTax: new Prisma.Decimal('20.0000'),
        totalGross: new Prisma.Decimal('100.0000'),
      },
      invoice: { number: 'INV-0001' },
      cashPaymentMovement: { id: 'movement-1' },
      lines: [{
        id: 'line-1', lineIndex: 0,
        invoiceLine: { itemNameSnapshot: 'Article test', descriptionSnapshot: null, quantity: new Prisma.Decimal('2.000000'), unitSnapshot: 'PCS' },
        inventoryMovement: { id: 'inventory-1' },
      }],
      refunds: [],
    }]);
    const authorization = {
      requireModuleForProduct: vi.fn().mockResolvedValue({ scopeMode: 'ALL_ESTABLISHMENTS', establishmentIds: [] }),
      assertEstablishment: vi.fn(),
    };
    const prisma = { posSale: { findMany } };
    const service = new PosSaleService(
      prisma as never,
      authorization as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );

    const result = await service.list({ userId: 'user-1' } as never, 'org-1', {
      productCode: 'ZAMUREK',
      establishmentId: 'est-1',
      q: 'INV-0001',
      limit: 20,
    } satisfies PosSaleListQuery);
    const page = result as { items: Array<Record<string, unknown>>; nextCursor: string | null };

    expect(authorization.requireModuleForProduct).toHaveBeenCalledWith(
      { userId: 'user-1' }, 'org-1', 'ZAMUREK', 'CASH', 'pos:reports:read',
    );
    expect(authorization.assertEstablishment).toHaveBeenCalledWith(
      expect.anything(), 'est-1',
    );
    expect(page).toEqual({
      items: [{
        id: 'sale-1',
        status: 'CONFIRMED',
        organizationId: 'org-1',
        establishmentId: 'est-1',
        productCode: 'ZAMUREK',
        terminalId: 'terminal-1',
        cashSessionId: 'session-1',
        salesOrderId: 'order-1',
        salesOrderNumber: 'SO-0001',
        invoiceId: 'invoice-1',
        invoiceNumber: 'INV-0001',
        paymentRecordId: 'payment-1',
        cashMovementId: 'movement-1',
        posSaleLineIds: ['line-1'],
        lines: [{ id: 'line-1', lineIndex: 0, descriptionSnapshot: 'Article test', quantity: '2.000000', unitSnapshot: 'PCS', inventoryMovementId: 'inventory-1', restockEligible: true }],
        currency: 'CDF',
        amountNet: '80.0000',
        amountTax: '20.0000',
        amountDue: '100.0000',
        amountTendered: '120.0000',
        amountApplied: '100.0000',
        changeDue: '20.0000',
        confirmedAt: '2026-11-19T10:00:00.000Z',
        refundStatus: 'ELIGIBLE',
        refundId: null,
        refundedAt: null,
      }],
      nextCursor: null,
    });
    expect(page.items[0]).not.toHaveProperty('idempotencyKey');
    expect(page.items[0]).not.toHaveProperty('inputHash');
    expect(page.items[0]).not.toHaveProperty('createdByUserId');
  });

  it('keeps the reference search predicate when reading a later cursor page', async () => {
    const findMany = vi.fn<(args: unknown) => Promise<never[]>>().mockResolvedValue([]);
    const authorization = {
      requireModuleForProduct: vi.fn().mockResolvedValue({ scopeMode: 'ALL_ESTABLISHMENTS', establishmentIds: [] }),
      assertEstablishment: vi.fn(),
    };
    const service = new PosSaleService(
      { posSale: { findMany } } as never,
      authorization as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
      undefined as never,
    );
    const cursor = Buffer.from(JSON.stringify({
      confirmedAt: '2026-11-19T10:00:00.000Z', id: 'sale-1', organizationId: 'org-1', productCode: 'ZAMUREK', q: 'INV-0001',
    }), 'utf8').toString('base64url');

    await service.list({ userId: 'user-1' } as never, 'org-1', {
      productCode: 'ZAMUREK', q: 'INV-0001', cursor,
    });

    const args = findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> };
    expect(args.where.AND).toEqual(expect.arrayContaining([
      { OR: [{ salesOrder: { number: { contains: 'INV-0001', mode: 'insensitive' } } }, { invoice: { number: { contains: 'INV-0001', mode: 'insensitive' } } }] },
      { OR: [{ confirmedAt: { lt: new Date('2026-11-19T10:00:00.000Z') } }, { confirmedAt: new Date('2026-11-19T10:00:00.000Z'), id: { lt: 'sale-1' } }] },
    ]));
  });
});
