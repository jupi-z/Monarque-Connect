import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { Prisma, type CommercialDocumentRenderJob } from '@prisma/client';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PrismaService } from '../database/prisma.service.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import { STORAGE_ADAPTER, type StorageAdapter, type UploadSession } from './storage-adapter.js';
import type { CommercialDocumentRenderRequestDto } from './documents.dto.js';
import { buildRefundReceiptSnapshot, buildSaleReceiptSnapshot } from './commercial-receipt-snapshot.js';
import { renderReceiptPdf, type CommercialReceiptSnapshotV1 } from './commercial-receipt.renderer.js';

const PRODUCT = 'MONARQUE_CONNECT' as const;
const TEMPLATE = 'commercial-receipt-v1';
const MAX_ATTEMPTS = 8;
const LEASE_MS = 15 * 60_000;
const MAX_PDF_BYTES = 4_000_000;
type SourceType = 'POS_SALE' | 'POS_REFUND';
type Context = { requestId: string; correlationId: string };

@Injectable()
export class CommercialDocumentRenderService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly outbox: PrismaOutboxWriter,
    @Inject(STORAGE_ADAPTER) private readonly storage: StorageAdapter,
  ) {}

  createSaleReceipt(principal: AuthPrincipal, organizationId: string, sourceId: string, input: CommercialDocumentRenderRequestDto, key?: string): Promise<unknown> {
    return this.createReceipt(principal, organizationId, sourceId, 'POS_SALE', input, key);
  }

  createRefundReceipt(principal: AuthPrincipal, organizationId: string, sourceId: string, input: CommercialDocumentRenderRequestDto, key?: string): Promise<unknown> {
    return this.createReceipt(principal, organizationId, sourceId, 'POS_REFUND', input, key);
  }

  private async createReceipt(principal: AuthPrincipal, organizationId: string, sourceId: string, sourceType: SourceType, input: CommercialDocumentRenderRequestDto, rawKey?: string): Promise<unknown> {
    const key = this.requireKey(rawKey);
    const normalized = { format: input.format, locale: input.locale ?? 'fr-CD' };
    const inputHash = this.hash({ sourceType, sourceId, ...normalized, templateVersion: TEMPLATE });
    const keyHash = this.hash(key);
    await this.authorization.requireModuleForProduct(principal, organizationId, PRODUCT, 'DOCUMENTS', 'documents:write');
    await this.authorization.requireModuleForProduct(principal, organizationId, PRODUCT, 'DOCUMENTS', 'documents:read');
    await this.authorization.requireModuleForProduct(principal, organizationId, PRODUCT, 'CASH', 'pos:reports:read');
    const eventContext = this.eventContext();

    let job: CommercialDocumentRenderJob;
    let requestedSnapshotHash: string | null = null;
    try { job = await this.prisma.$transaction(async (tx) => {
      const txContext = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, PRODUCT, 'DOCUMENTS', 'documents:write');
      await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, PRODUCT, 'DOCUMENTS', 'documents:read');
      await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, PRODUCT, 'CASH', 'pos:reports:read');
      const snapshot = sourceType === 'POS_SALE'
        ? await buildSaleReceiptSnapshot(tx, organizationId, sourceId)
        : await buildRefundReceiptSnapshot(tx, organizationId, sourceId);
      await this.authorization.assertEstablishmentInTransaction(tx, txContext, snapshot.establishmentId);
      const snapshotHash = this.hash(snapshot);
      requestedSnapshotHash = snapshotHash;
      const byKey = await tx.commercialDocumentRenderJob.findFirst({
        where: { organizationId, createdByUserId: principal.userId, idempotencyKeyHash: keyHash },
      });
      if (byKey) {
        if (byKey.inputHash !== inputHash || byKey.snapshotHash !== snapshotHash) throw new ConflictException('Idempotency-Key was already used with a different receipt command');
        return byKey;
      }
      const existing = await tx.commercialDocumentRenderJob.findFirst({
        where: { organizationId, sourceType, sourceId, documentType: 'RECEIPT', format: normalized.format, templateVersion: TEMPLATE, snapshotHash },
      });
      if (existing) {
        if (existing.locale !== normalized.locale) throw new ConflictException('A receipt revision already exists for this source and format');
        return existing;
      }
      const id = randomUUID();
      const created = await tx.commercialDocumentRenderJob.create({ data: {
        id, organizationId, establishmentId: snapshot.establishmentId, createdByUserId: principal.userId,
        sourceType, sourceId, productCode: PRODUCT, documentType: 'RECEIPT', format: normalized.format,
        locale: normalized.locale, templateVersion: TEMPLATE, snapshotVersion: snapshot.version,
        snapshotJson: snapshot as unknown as Prisma.InputJsonValue, snapshotHash, idempotencyKeyHash: keyHash,
        inputHash, status: 'REQUESTED',
      } });
      await tx.auditEvent.create({ data: {
        id: randomUUID(), action: 'DOCUMENT_RENDER_REQUESTED', actorUserId: principal.userId,
        organizationId, establishmentId: snapshot.establishmentId, targetType: 'CommercialDocumentRenderJob', targetId: id,
        requestId: eventContext.requestId, correlationId: eventContext.correlationId,
        metadataJson: { sourceType, format: normalized.format, templateVersion: TEMPLATE, snapshotHash },
      } });
      await this.outbox.enqueue(tx, createDomainEvent({
        eventType: 'commercial_document.render_requested.v1', eventVersion: 1,
        occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId },
        aggregate: { type: 'CommercialDocumentRenderJob', id }, organizationId,
        establishmentId: snapshot.establishmentId, correlationId: eventContext.correlationId,
        requestId: eventContext.requestId, dataClassification: 'CONFIDENTIAL', purpose: 'commercial-document-rendering',
        payload: { sourceType, format: normalized.format, templateVersion: TEMPLATE, snapshotHash },
      }));
      return created;
    }); } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
      if (!requestedSnapshotHash) throw new ConflictException('Concurrent receipt request could not be resolved safely');
      const byKey = await this.prisma.commercialDocumentRenderJob.findFirst({ where: { organizationId, createdByUserId: principal.userId, idempotencyKeyHash: keyHash } });
      const bySource = await this.prisma.commercialDocumentRenderJob.findFirst({ where: { organizationId, sourceType, sourceId, documentType: 'RECEIPT', format: normalized.format, templateVersion: TEMPLATE, snapshotHash: requestedSnapshotHash } });
      job = byKey ?? bySource ?? (() => { throw new ConflictException('Concurrent receipt request could not be resolved safely'); })();
      if (job.inputHash !== inputHash || job.locale !== normalized.locale) throw new ConflictException('Receipt request conflicts with an existing idempotent command');
    }

    // Revalidate both module permissions and establishment scope on every replay before returning metadata.
    const currentContext = await this.authorization.requireModuleForProduct(principal, organizationId, PRODUCT, 'DOCUMENTS', 'documents:write');
    await this.authorization.requireModuleForProduct(principal, organizationId, PRODUCT, 'DOCUMENTS', 'documents:read');
    await this.authorization.requireModuleForProduct(principal, organizationId, PRODUCT, 'CASH', 'pos:reports:read');
    await this.authorization.assertEstablishment(currentContext, job.establishmentId);
    if (job.status === 'AVAILABLE' && job.documentId) return this.documentResponse(organizationId, job.documentId, true);
    if (job.attemptCount >= MAX_ATTEMPTS) throw new ServiceUnavailableException('Receipt rendering reached its retry limit');

    const leaseToken = randomUUID();
    const now = new Date();
    const claimed = await this.prisma.commercialDocumentRenderJob.updateMany({
      where: { id: job.id, organizationId, status: { in: ['REQUESTED', 'RETRYABLE'] }, attemptCount: { lt: MAX_ATTEMPTS }, OR: [{ leaseExpiresAt: null }, { leaseExpiresAt: { lte: now } }] },
      data: { leaseToken, leaseExpiresAt: new Date(now.getTime() + LEASE_MS), attemptCount: { increment: 1 }, lastErrorCode: null },
    });
    if (claimed.count !== 1) {
      job = await this.prisma.commercialDocumentRenderJob.findFirstOrThrow({ where: { id: job.id, organizationId } });
      if (job.status === 'AVAILABLE' && job.documentId) return this.documentResponse(organizationId, job.documentId, true);
      throw new ConflictException('Receipt rendering is already in progress; retry with the same Idempotency-Key');
    }

    try {
      const snapshot = job.snapshotJson as unknown as CommercialReceiptSnapshotV1;
      const bytes = await renderReceiptPdf(snapshot, job.format, job.locale);
      if (bytes.byteLength < 1 || bytes.byteLength > MAX_PDF_BYTES) throw new Error('RENDERED_SIZE_INVALID');
      const checksum = createHash('sha256').update(bytes).digest('hex');
      let document = job.documentId ? await this.findDocument(organizationId, job.documentId) : null;
      if (!document) {
        const documentId = randomUUID();
        const session = await this.storage.beginUpload({ documentId, mediaType: 'application/pdf', byteSize: BigInt(bytes.byteLength) });
        try { document = await this.createPendingDocument(principal, job, documentId, session, BigInt(bytes.byteLength), leaseToken, eventContext); }
        catch (error) { try { await this.storage.revoke(session.storageKey); } catch { /* retryable orphan cleanup */ } throw error; }
      } else if (!document.storageKey || !document.uploadToken || !document.uploadExpiresAt || document.uploadExpiresAt.getTime() <= Date.now()) {
        const previousKey = document.storageKey;
        const session = await this.storage.beginUpload({ documentId: randomUUID(), mediaType: 'application/pdf', byteSize: BigInt(bytes.byteLength) });
        try { document = await this.replaceUploadSession(job, document.id, session, BigInt(bytes.byteLength), leaseToken); }
        catch (error) { try { await this.storage.revoke(session.storageKey); } catch { /* retryable orphan cleanup */ } throw error; }
        if (previousKey) { try { await this.storage.revoke(previousKey); } catch { /* orphan cleanup is retried by the storage lifecycle */ } }
      }
      const receipt = await this.storage.writeUpload(document.storageKey!, document.uploadToken!, Readable.from(Buffer.from(bytes)));
      if (receipt.byteSize !== BigInt(bytes.byteLength) || receipt.checksumSha256 !== checksum) throw new Error('STORAGE_RECEIPT_MISMATCH');
      await this.storage.completeUpload(document.storageKey!, checksum, BigInt(bytes.byteLength));
      await this.finalize(principal, job, document.id, checksum, BigInt(bytes.byteLength), leaseToken, eventContext);
      return this.documentResponse(organizationId, document.id, false);
    } catch (error) {
      await this.prisma.commercialDocumentRenderJob.updateMany({
        where: { id: job.id, organizationId, leaseToken },
        data: { status: 'RETRYABLE', lastErrorCode: this.safeErrorCode(error), leaseToken: null, leaseExpiresAt: null },
      });
      throw error instanceof ConflictException || error instanceof NotFoundException || error instanceof ForbiddenException
        ? error
        : new ServiceUnavailableException('Commercial receipt rendering is temporarily unavailable');
    }
  }

  private async createPendingDocument(principal: AuthPrincipal, job: CommercialDocumentRenderJob, id: string, session: UploadSession, byteSize: bigint, leaseToken: string, eventContext: Context) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.commercialDocumentRenderJob.findFirstOrThrow({ where: { id: job.id, organizationId: job.organizationId, leaseToken, leaseExpiresAt: { gt: new Date() } } });
      if (current.documentId) return tx.document.findFirstOrThrow({ where: { id: current.documentId, organizationId: job.organizationId } });
      const sourceRows = job.sourceType === 'POS_SALE'
        ? await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "pos_sales" WHERE "id" = ${job.sourceId}::uuid AND "organization_id" = ${job.organizationId}::uuid FOR UPDATE`
        : await tx.$queryRaw<Array<{ id: string }>>`SELECT "id" FROM "pos_refunds" WHERE "id" = ${job.sourceId}::uuid AND "organization_id" = ${job.organizationId}::uuid FOR UPDATE`;
      if (sourceRows.length !== 1) throw new NotFoundException('Receipt source not found');
      const document = await tx.document.create({ data: {
        id, organizationId: job.organizationId, establishmentId: job.establishmentId,
        originalFilename: `${job.sourceType === 'POS_SALE' ? 'receipt' : 'refund'}-${job.sourceId}.pdf`,
        mediaType: 'application/pdf', byteSize, status: 'PENDING_UPLOAD', classification: 'CONFIDENTIAL',
        uploadedByUserId: principal.userId, storageKey: session.storageKey, uploadToken: session.uploadToken, uploadExpiresAt: session.expiresAt,
      } });
      const latest = await tx.commercialDocumentRender.findFirst({
        where: { organizationId: job.organizationId, sourceType: job.sourceType, sourceId: job.sourceId, documentType: 'RECEIPT', format: job.format },
        orderBy: { revision: 'desc' },
        select: { id: true, revision: true },
      });
      await tx.commercialDocumentRender.create({ data: {
        id: randomUUID(), organizationId: job.organizationId, establishmentId: job.establishmentId, documentId: id,
        createdByUserId: principal.userId, sourceType: job.sourceType, sourceId: job.sourceId,
        productCode: job.productCode, documentType: 'RECEIPT', format: job.format, locale: job.locale,
        templateVersion: job.templateVersion, snapshotVersion: job.snapshotVersion,
        snapshotJson: job.snapshotJson as Prisma.InputJsonValue, snapshotHash: job.snapshotHash,
        revision: (latest?.revision ?? 0) + 1, renderedAt: new Date(), supersedesRenderId: latest?.id ?? null,
      } });
      await tx.documentLink.create({ data: {
        id: randomUUID(), organizationId: job.organizationId, establishmentId: job.establishmentId,
        documentId: id, targetType: job.sourceType, targetId: job.sourceId, createdByUserId: principal.userId,
      } });
      await tx.commercialDocumentRenderJob.update({ where: { id: job.id }, data: { documentId: id } });
      await tx.auditEvent.create({ data: {
        id: randomUUID(), action: 'DOCUMENT_RENDER_REQUESTED', actorUserId: principal.userId,
        organizationId: job.organizationId, establishmentId: job.establishmentId,
        targetType: 'Document', targetId: id, requestId: eventContext.requestId, correlationId: eventContext.correlationId,
        metadataJson: { sourceType: job.sourceType, format: job.format, byteSize: byteSize.toString() },
      } });
      return document;
    });
  }

  private async replaceUploadSession(job: CommercialDocumentRenderJob, documentId: string, session: UploadSession, byteSize: bigint, leaseToken: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.commercialDocumentRenderJob.findFirstOrThrow({ where: { id: job.id, organizationId: job.organizationId, leaseToken, leaseExpiresAt: { gt: new Date() } }, select: { id: true } });
      const changed = await tx.document.updateMany({ where: { id: documentId, organizationId: job.organizationId, status: 'PENDING_UPLOAD' }, data: { byteSize, storageKey: session.storageKey, uploadToken: session.uploadToken, uploadExpiresAt: session.expiresAt } });
      if (!changed.count) throw new ConflictException('Pending receipt upload changed concurrently');
      return tx.document.findFirstOrThrow({ where: { id: documentId, organizationId: job.organizationId } });
    });
  }

  private async finalize(principal: AuthPrincipal, job: CommercialDocumentRenderJob, documentId: string, checksum: string, byteSize: bigint, leaseToken: string, eventContext: Context): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const locked = await tx.commercialDocumentRenderJob.findFirst({ where: { id: job.id, organizationId: job.organizationId, leaseToken }, select: { id: true, status: true, leaseExpiresAt: true } });
      if (!locked) throw new ConflictException('Receipt render lease was lost before finalization');
      if (locked.status === 'AVAILABLE') return;
      if (!locked.leaseExpiresAt || locked.leaseExpiresAt.getTime() <= Date.now()) throw new ConflictException('Receipt render lease expired before finalization');
      const changed = await tx.document.updateMany({ where: { id: documentId, organizationId: job.organizationId, status: 'PENDING_UPLOAD', byteSize }, data: { status: 'AVAILABLE', checksumSha256: checksum, uploadToken: null, uploadExpiresAt: null } });
      if (!changed.count) throw new ConflictException('Receipt document changed before finalization');
      await tx.commercialDocumentRenderJob.update({ where: { id: job.id }, data: { status: 'AVAILABLE', availableAt: new Date(), lastErrorCode: null, leaseToken: null, leaseExpiresAt: null } });
      await tx.auditEvent.create({ data: {
        id: randomUUID(), action: 'DOCUMENT_RENDER_AVAILABLE', actorUserId: principal.userId,
        organizationId: job.organizationId, establishmentId: job.establishmentId,
        targetType: 'Document', targetId: documentId, requestId: eventContext.requestId, correlationId: eventContext.correlationId,
        metadataJson: { sourceType: job.sourceType, format: job.format, checksumSha256: checksum, byteSize: byteSize.toString() },
      } });
      await this.outbox.enqueue(tx, createDomainEvent({
        eventType: 'commercial_document.available.v1', eventVersion: 1, occurredAt: new Date().toISOString(),
        actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Document', id: documentId },
        organizationId: job.organizationId, establishmentId: job.establishmentId,
        correlationId: eventContext.correlationId, requestId: eventContext.requestId,
        dataClassification: 'CONFIDENTIAL', purpose: 'commercial-document-rendering',
        payload: { sourceType: job.sourceType, format: job.format, checksumSha256: checksum, byteSize: byteSize.toString() },
      }));
    });
  }

  private async findDocument(organizationId: string, id: string) {
    return this.prisma.document.findFirst({ where: { id, organizationId }, select: { id: true, byteSize: true, status: true, storageKey: true, uploadToken: true, uploadExpiresAt: true } });
  }

  private async documentResponse(organizationId: string, id: string, replayed: boolean): Promise<unknown> {
    const document = await this.prisma.document.findFirst({ where: { id, organizationId }, select: { id: true, organizationId: true, establishmentId: true, originalFilename: true, mediaType: true, byteSize: true, checksumSha256: true, status: true, classification: true, createdAt: true } });
    if (!document || document.status !== 'AVAILABLE' || !document.checksumSha256) throw new ServiceUnavailableException('Receipt document is not yet available');
    return { document: { ...document, byteSize: document.byteSize.toString(), createdAt: document.createdAt.toISOString() }, replayed };
  }

  private requireKey(key?: string): string {
    if (!key?.trim() || key.trim().length < 16 || key.length > 200 || /[\r\n]/.test(key)) throw new BadRequestException('Idempotency-Key is required and invalid');
    return key.trim();
  }
  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
  private safeErrorCode(error: unknown): string {
    if (error instanceof ConflictException) return 'RENDER_CONFLICT';
    if (error instanceof NotFoundException) return 'SOURCE_NOT_FOUND';
    if (error instanceof ForbiddenException) return 'ACCESS_DENIED';
    const code = error instanceof Error ? error.message : '';
    return /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : 'RENDER_OR_STORAGE_FAILURE';
  }
  private eventContext(): Context {
    const context = currentEventContext();
    return context?.requestId ? { requestId: context.requestId, correlationId: context.correlationId } : createRequestContext();
  }
}
