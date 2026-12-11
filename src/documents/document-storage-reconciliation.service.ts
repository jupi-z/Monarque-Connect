import { Inject, Injectable } from '@nestjs/common';
import { MAX_STORAGE_BYTES, QuotaService } from '../entitlements/quota.service.js';
import type { ProductCode } from '../products/product-code.js';
import { PrismaService } from '../database/prisma.service.js';
import { STORAGE_ADAPTER, type StorageAdapter } from './storage-adapter.js';

const MINIMUM_ORPHAN_AGE_HOURS = 24;
const MAXIMUM_SCAN_OBJECTS = 100_000;

export type DocumentStorageReconciliationOptions = {
  apply?: boolean;
  olderThanHours?: number;
  maxObjects?: number;
};

export type DocumentStorageReconciliationResult = {
  mode: 'DRY_RUN' | 'APPLY';
  cutoff: string;
  scanned: number;
  candidates: number;
  deleted: number;
  retainedReferenced: number;
  retainedRecent: number;
  retainedUnknownDate: number;
  failures: number;
  quotaReconciled: number;
  complete: boolean;
};

@Injectable()
export class DocumentStorageReconciliationService {
  constructor(private readonly prisma: PrismaService, @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter, private readonly quotas: QuotaService) {}

  async reconcile(options: DocumentStorageReconciliationOptions = {}): Promise<DocumentStorageReconciliationResult> {
    const apply = options.apply === true;
    const olderThanHours = options.olderThanHours ?? MINIMUM_ORPHAN_AGE_HOURS;
    const maxObjects = options.maxObjects ?? MAXIMUM_SCAN_OBJECTS;
    if (!Number.isInteger(olderThanHours) || olderThanHours < MINIMUM_ORPHAN_AGE_HOURS || olderThanHours > 24 * 365) {
      throw new Error(`Orphan cleanup age must be between ${MINIMUM_ORPHAN_AGE_HOURS} hours and one year`);
    }
    if (!Number.isInteger(maxObjects) || maxObjects < 1 || maxObjects > MAXIMUM_SCAN_OBJECTS) {
      throw new Error(`Storage reconciliation scan limit must be between 1 and ${MAXIMUM_SCAN_OBJECTS}`);
    }

    const cutoffDate = new Date(Date.now() - olderThanHours * 60 * 60 * 1000);
    const result: DocumentStorageReconciliationResult = {
      mode: apply ? 'APPLY' : 'DRY_RUN', cutoff: cutoffDate.toISOString(), scanned: 0, candidates: 0, deleted: 0,
      retainedReferenced: 0, retainedRecent: 0, retainedUnknownDate: 0, failures: 0, quotaReconciled: 0, complete: true,
    };
    const seenTokens = new Set<string>();
    let continuationToken: string | undefined;

    while (result.scanned < maxObjects) {
      const page = await this.storage.listObjectsPage(continuationToken);
      const objects = page.objects.slice(0, maxObjects - result.scanned);
      if (objects.length < page.objects.length) result.complete = false;
      const keys = objects.map((object) => object.storageKey);
      const referenced = keys.length ? await this.prisma.document.findMany({
        where: { storageKey: { in: keys } }, select: { id: true, organizationId: true, productCode: true, byteSize: true, storageKey: true, status: true, revokedAt: true },
      }) : [];
      const byKey = new Map(referenced.flatMap((document) => document.storageKey ? [[document.storageKey, document] as const] : []));

      for (const object of objects) {
        result.scanned += 1;
        if (!object.lastModified) { result.retainedUnknownDate += 1; continue; }
        if (object.lastModified > cutoffDate) { result.retainedRecent += 1; continue; }
        const document = byKey.get(object.storageKey);
        if (document && document.status !== 'REVOKED') { result.retainedReferenced += 1; continue; }

        result.candidates += 1;
        if (!apply) continue;

        // Recheck immediately before deletion so an object that became referenced during
        // the scan is never removed based on a stale page-level lookup.
        const current = await this.prisma.document.findUnique({ where: { storageKey: object.storageKey }, select: { id: true, organizationId: true, productCode: true, byteSize: true, storageKey: true, status: true, revokedAt: true } });
        if (current && current.status !== 'REVOKED') { result.retainedReferenced += 1; result.candidates -= 1; continue; }
        try {
          await this.storage.revoke(object.storageKey);
          result.deleted += 1;
          if (current?.status === 'REVOKED') {
            await this.releaseRevokedDocumentCapacity(current);
            result.quotaReconciled += 1;
          }
        } catch {
          result.failures += 1;
        }
      }

      if (!page.continuationToken) break;
      if (seenTokens.has(page.continuationToken)) throw new Error('Storage reconciliation received a repeated pagination token');
      seenTokens.add(page.continuationToken);
      continuationToken = page.continuationToken;
      if (result.scanned >= maxObjects) { result.complete = false; break; }
    }
    // A prior object deletion may have succeeded while its quota transaction failed.
    // Retrying deletion is idempotent; the deterministic quota idempotency key makes
    // this repair safe after either partial outcome.
    if (apply) {
      const revokedDocuments = await this.prisma.document.findMany({
        where: { status: 'REVOKED', storageKey: { not: null } },
        orderBy: [{ revokedAt: 'asc' }, { id: 'asc' }],
        take: maxObjects,
        select: { id: true, organizationId: true, productCode: true, byteSize: true, storageKey: true, revokedAt: true },
      });
      if (revokedDocuments.length === maxObjects) result.complete = false;
      for (const document of revokedDocuments) {
        if (!document.storageKey) continue;
        const pending = await this.hasPendingCapacityRelease(document);
        if (!pending) continue;
        try {
          await this.storage.revoke(document.storageKey);
          await this.releaseRevokedDocumentCapacity(document);
          result.quotaReconciled += 1;
        } catch {
          result.failures += 1;
        }
      }
    }
    return result;
  }

  private async hasPendingCapacityRelease(document: { id: string; organizationId: string; productCode: string; storageKey: string | null; revokedAt: Date | null }): Promise<boolean> {
    if (!document.storageKey) return false;
    const reservationKey = `document-storage:${document.storageKey}`;
    const releaseKey = `document-storage-release:${document.id}`;
    const [reservation, release, usage] = await Promise.all([
      this.prisma.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: document.organizationId, productCode: document.productCode, idempotencyKey: reservationKey } }, select: { status: true } }),
      this.prisma.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: document.organizationId, productCode: document.productCode, idempotencyKey: releaseKey } }, select: { id: true } }),
      this.prisma.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId: document.organizationId, productCode: document.productCode, quotaCode: MAX_STORAGE_BYTES, periodKey: 'CURRENT' } }, select: { id: true, createdAt: true } }),
    ]);
    const usageIncludedDocument = Boolean(usage && document.revokedAt && document.revokedAt >= usage.createdAt);
    return reservation?.status === 'HELD' || (reservation?.status === 'COMMITTED' && !release) || (!reservation && usageIncludedDocument && !release);
  }

  private async releaseRevokedDocumentCapacity(document: { id: string; organizationId: string; productCode: string; byteSize: bigint; storageKey: string | null; revokedAt: Date | null }): Promise<void> {
    if (!document.storageKey) return;
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "organizations" WHERE "id" = ${document.organizationId}::uuid FOR UPDATE`;
      const reservation = await tx.quotaReservation.findUnique({ where: { organizationId_productCode_idempotencyKey: { organizationId: document.organizationId, productCode: document.productCode, idempotencyKey: `document-storage:${document.storageKey}` } }, select: { id: true, status: true } });
      if (reservation?.status === 'HELD') {
        await this.quotas.releaseForProductInTransaction(tx, reservation.id, document.productCode as ProductCode);
        return;
      }
      if (reservation?.status === 'RELEASED') return;
      if (!reservation) {
        const usage = await tx.organizationQuotaUsage.findUnique({ where: { organizationId_productCode_quotaCode_periodKey: { organizationId: document.organizationId, productCode: document.productCode, quotaCode: MAX_STORAGE_BYTES, periodKey: 'CURRENT' } }, select: { id: true, createdAt: true } });
        if (!usage) {
          const baseline = await tx.document.aggregate({ where: { organizationId: document.organizationId, productCode: document.productCode, status: { in: ['PENDING_UPLOAD', 'AVAILABLE'] } }, _sum: { byteSize: true } });
          await this.quotas.initializeCapacityUsageIfConfiguredForProduct(tx, document.productCode as ProductCode, {
            organizationId: document.organizationId,
            quotaCode: MAX_STORAGE_BYTES,
            initialUsedValue: (baseline._sum.byteSize ?? 0n) + document.byteSize,
          }, 'BYTES');
        } else if (!document.revokedAt || document.revokedAt < usage.createdAt) {
          return;
        }
      }
      await this.quotas.releaseCapacityIfConfiguredForProduct(tx, document.productCode as ProductCode, {
        organizationId: document.organizationId,
        quotaCode: MAX_STORAGE_BYTES,
        amount: document.byteSize,
        direction: 'DECREASE',
        idempotencyKey: `document-storage-release:${document.id}`,
        resourceType: 'Document',
        resourceId: document.id,
      });
    });
  }
}
