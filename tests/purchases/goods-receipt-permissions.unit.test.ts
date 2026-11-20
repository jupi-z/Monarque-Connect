import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import { GoodsReceiptService } from '../../src/purchases/goods-receipt.service.js';

const principal = { userId: '00000000-0000-0000-0000-000000000001', sessionId: '00000000-0000-0000-0000-000000000002' };
const organizationId = '00000000-0000-0000-0000-000000000003';
const purchaseOrderId = '00000000-0000-0000-0000-000000000004';

describe('GoodsReceipt permission contract', () => {
  it('uses the dedicated receipts read permission', async () => {
    const authorization = {
      requireModule: vi.fn().mockResolvedValue({ organizationId, scopeMode: 'ALL_ESTABLISHMENTS', establishmentIds: [] }),
      assertEstablishment: vi.fn(),
    };
    const prisma = {
      purchaseOrder: { findFirst: vi.fn().mockResolvedValue({ establishmentId: '00000000-0000-0000-0000-000000000005' }) },
      goodsReceipt: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const service = new GoodsReceiptService(prisma as never, authorization as never, {} as never);

    await service.list(principal, organizationId, purchaseOrderId, { limit: 20 });

    expect(authorization.requireModule).toHaveBeenCalledWith(principal, organizationId, 'PURCHASES', 'purchases:receipts:read');
  });

  it('uses the dedicated receipts write permission before loading the order', async () => {
    const authorization = {
      requireModule: vi.fn().mockResolvedValue({ organizationId, scopeMode: 'ALL_ESTABLISHMENTS', establishmentIds: [] }),
      assertEstablishment: vi.fn(),
    };
    const prisma = { purchaseOrder: { findFirst: vi.fn().mockResolvedValue(null) } };
    const service = new GoodsReceiptService(prisma as never, authorization as never, {} as never);

    await expect(service.create(principal, organizationId, purchaseOrderId, {
      receivedAt: '2026-11-20T00:00:00.000Z',
      lines: [{ purchaseOrderLineId: '00000000-0000-0000-0000-000000000006', quantity: '1' }],
    }, 'receipt-permission-test')).rejects.toBeInstanceOf(NotFoundException);

    expect(authorization.requireModule).toHaveBeenCalledWith(principal, organizationId, 'PURCHASES', 'purchases:receipts:write');
  });
});
