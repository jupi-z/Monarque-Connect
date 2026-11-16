import { Inject, Injectable } from '@nestjs/common';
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
  complete: boolean;
};

@Injectable()
export class DocumentStorageReconciliationService {
  constructor(private readonly prisma: PrismaService, @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter) {}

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
      retainedReferenced: 0, retainedRecent: 0, retainedUnknownDate: 0, failures: 0, complete: true,
    };
    const seenTokens = new Set<string>();
    let continuationToken: string | undefined;

    while (result.scanned < maxObjects) {
      const page = await this.storage.listObjectsPage(continuationToken);
      const objects = page.objects.slice(0, maxObjects - result.scanned);
      if (objects.length < page.objects.length) result.complete = false;
      const keys = objects.map((object) => object.storageKey);
      const referenced = keys.length ? await this.prisma.document.findMany({
        where: { storageKey: { in: keys } }, select: { storageKey: true, status: true },
      }) : [];
      const byKey = new Map(referenced.flatMap((document) => document.storageKey ? [[document.storageKey, document.status] as const] : []));

      for (const object of objects) {
        result.scanned += 1;
        if (!object.lastModified) { result.retainedUnknownDate += 1; continue; }
        if (object.lastModified > cutoffDate) { result.retainedRecent += 1; continue; }
        const status = byKey.get(object.storageKey);
        if (status && status !== 'REVOKED') { result.retainedReferenced += 1; continue; }

        result.candidates += 1;
        if (!apply) continue;

        // Recheck immediately before deletion so an object that became referenced during
        // the scan is never removed based on a stale page-level lookup.
        const current = await this.prisma.document.findUnique({ where: { storageKey: object.storageKey }, select: { status: true } });
        if (current && current.status !== 'REVOKED') { result.retainedReferenced += 1; result.candidates -= 1; continue; }
        try {
          await this.storage.revoke(object.storageKey);
          result.deleted += 1;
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
    return result;
  }
}
