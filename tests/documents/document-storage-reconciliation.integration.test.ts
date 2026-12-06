import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedReferenceData } from '../../prisma/seed.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { DocumentStorageReconciliationService } from '../../src/documents/document-storage-reconciliation.service.js';
import type { StorageAdapter, StoredObject } from '../../src/documents/storage-adapter.js';
import { PrismaOutboxWriter } from '../../src/events/prisma-outbox.writer.js';
import { QuotaService, MAX_STORAGE_BYTES } from '../../src/entitlements/quota.service.js';
import { SubscriptionService } from '../../src/entitlements/subscription.service.js';

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error('TEST_DATABASE_URL is required for document storage reconciliation tests');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

describe('C5 object-storage reconciliation', () => {
  let organizationId: string;
  let establishmentId: string;
  let actorId: string;

  beforeAll(async () => {
    await prisma.$connect();
    await seedReferenceData(prisma);
    organizationId = randomUUID();
    const businessType = await prisma.businessType.findFirstOrThrow({ select: { code: true } });
    await prisma.organization.create({ data: { id: organizationId, businessTypeCode: businessType.code, name: 'C5 reconciliation fixture', handle: `c5-recon-${organizationId.slice(0, 8)}`, defaultCurrency: 'CDF' } });
    establishmentId = randomUUID();
    await prisma.establishment.create({ data: { id: establishmentId, organizationId, code: 'C5-RECON', name: 'C5 reconciliation fixture', type: 'OFFICE' } });
    actorId = randomUUID();
    const email = `c5-recon-${actorId}@example.test`;
    await prisma.user.create({ data: { id: actorId, email, normalizedEmail: email, passwordHash: 'not-used', firstName: 'C5', lastName: 'Reconciler' } });
  });

  afterAll(async () => {
    if (organizationId) {
      await prisma.document.deleteMany({ where: { organizationId } });
      await prisma.establishment.deleteMany({ where: { id: establishmentId } });
      await prisma.organization.deleteMany({ where: { id: organizationId } });
    }
    if (actorId) await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('defaults to dry-run, protects referenced/recent objects, and retries a failed deletion idempotently', async () => {
    const old = new Date(Date.now() - 48 * 60 * 60 * 1000);
    const recent = new Date(Date.now() - 60 * 60 * 1000);
    const liveKey = `documents/${randomUUID()}`;
    const revokedKey = `documents/${randomUUID()}`;
    const orphanKey = `documents/${randomUUID()}`;
    const recentKey = `documents/${randomUUID()}`;
    const unknownDateKey = `documents/${randomUUID()}`;
    await prisma.document.create({ data: {
      id: randomUUID(), organizationId, establishmentId, originalFilename: 'live.pdf', mediaType: 'application/pdf', byteSize: 1n,
      storageKey: liveKey, uploadedByUserId: actorId, status: 'AVAILABLE', checksumSha256: 'a'.repeat(64),
    } });
    await prisma.document.create({ data: {
      id: randomUUID(), organizationId, establishmentId, originalFilename: 'revoked.pdf', mediaType: 'application/pdf', byteSize: 1n,
      storageKey: revokedKey, uploadedByUserId: actorId, status: 'REVOKED', checksumSha256: 'b'.repeat(64), revokedAt: old,
    } });

    const objects: StoredObject[] = [
      { storageKey: liveKey, lastModified: old }, { storageKey: revokedKey, lastModified: old },
      { storageKey: orphanKey, lastModified: old }, { storageKey: recentKey, lastModified: recent },
      { storageKey: unknownDateKey, lastModified: null },
    ];
    const deleted = new Set<string>();
    let failOrphanOnce = true;
    const revokeMock = vi.fn((key: string): Promise<void> => {
      if (key === orphanKey && failOrphanOnce) { failOrphanOnce = false; return Promise.reject(new Error('synthetic transient storage failure')); }
      deleted.add(key);
      return Promise.resolve();
    });
    const storage = {
      listObjectsPage: vi.fn((token?: string) => Promise.resolve({
        objects: objects.filter((object) => !deleted.has(object.storageKey) && (!token || object.storageKey > token)).sort((a, b) => a.storageKey < b.storageKey ? -1 : a.storageKey > b.storageKey ? 1 : 0),
        continuationToken: null,
      })),
      revoke: revokeMock,
    } as unknown as StorageAdapter;
    const outbox = new PrismaOutboxWriter();
    const realQuotas = new QuotaService(prisma as never, new SubscriptionService(prisma as never, outbox), outbox);
    const usageId = randomUUID();
    const reservationId = randomUUID();
    await prisma.organizationQuotaUsage.create({ data: { id: usageId, organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_STORAGE_BYTES, periodKey: 'CURRENT', limitValue: 100n, reservedValue: 1n } });
    await prisma.quotaReservation.create({ data: { id: reservationId, organizationId, productCode: 'MONARQUE_CONNECT', quotaCode: MAX_STORAGE_BYTES, periodKey: 'CURRENT', amount: 1n, limitValue: 100n, status: 'HELD', idempotencyKey: `document-storage:${revokedKey}` } });
    let failQuotaReleaseOnce = true;
    const quotaOperations = {
      releaseForProductInTransaction: vi.fn(async (...args: Parameters<typeof realQuotas.releaseForProductInTransaction>) => {
        if (failQuotaReleaseOnce) { failQuotaReleaseOnce = false; throw new Error('synthetic quota database failure'); }
        return realQuotas.releaseForProductInTransaction(...args);
      }),
      releaseCapacityIfConfiguredForProduct: realQuotas.releaseCapacityIfConfiguredForProduct.bind(realQuotas),
      initializeCapacityUsageIfConfiguredForProduct: realQuotas.initializeCapacityUsageIfConfiguredForProduct.bind(realQuotas),
    };
    const service = new DocumentStorageReconciliationService(prisma as unknown as PrismaService, storage, quotaOperations as never);

    await expect(service.reconcile({ olderThanHours: 1 })).rejects.toThrow(/minimum|between/i);
    const dryRun = await service.reconcile();
    expect(dryRun).toMatchObject({ mode: 'DRY_RUN', scanned: 5, candidates: 2, deleted: 0, retainedReferenced: 1, retainedRecent: 1, retainedUnknownDate: 1, failures: 0, complete: true });
    expect(revokeMock.mock.calls).toHaveLength(0);

    const firstApply = await service.reconcile({ apply: true });
    expect(firstApply).toMatchObject({ mode: 'APPLY', candidates: 2, deleted: 1, retainedReferenced: 1, failures: 2, quotaReconciled: 1, complete: true });
    expect(quotaOperations.releaseForProductInTransaction).toHaveBeenCalledTimes(2);
    await expect(prisma.quotaReservation.findUnique({ where: { id: reservationId } })).resolves.toMatchObject({ status: 'RELEASED' });
    await expect(prisma.organizationQuotaUsage.findUnique({ where: { id: usageId } })).resolves.toMatchObject({ reservedValue: 0n });
    expect(deleted.has(liveKey)).toBe(false);
    expect(deleted.has(revokedKey)).toBe(true);
    expect(deleted.has(orphanKey)).toBe(false);

    const retry = await service.reconcile({ apply: true });
    expect(retry).toMatchObject({ mode: 'APPLY', candidates: 1, deleted: 1, failures: 0, complete: true });
    expect(deleted.has(orphanKey)).toBe(true);
  });
});
