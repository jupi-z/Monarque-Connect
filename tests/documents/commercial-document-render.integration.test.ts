import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seedReferenceData } from '../../prisma/seed.js';

const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;
if (!connectionString) throw new Error('TEST_DATABASE_URL is required for commercial document migration tests');
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

describe('C5 commercial render persistence', () => {
  let organizationId: string;
  let establishmentId: string;
  let actorId: string;

  beforeAll(async () => {
    await prisma.$connect();
    await seedReferenceData(prisma);
    const id = randomUUID();
    organizationId = id;
    const businessType = await prisma.businessType.findFirstOrThrow({ select: { code: true } });
    await prisma.organization.create({ data: { id, businessTypeCode: businessType.code, name: 'C5 render fixture', handle: `c5-render-${id.slice(0, 8)}`, defaultCurrency: 'CDF' } });
    establishmentId = randomUUID();
    await prisma.establishment.create({ data: { id: establishmentId, organizationId, code: 'C5-RENDER', name: 'C5 render fixture', type: 'OFFICE' } });
    actorId = randomUUID();
    const email = `c5-render-${actorId}@example.test`;
    await prisma.user.create({ data: { id: actorId, email, normalizedEmail: email, passwordHash: 'not-used', firstName: 'C5', lastName: 'Renderer' } });
  });

  afterAll(async () => {
    if (organizationId) {
      await prisma.commercialDocumentRenderJob.deleteMany({ where: { organizationId } });
      await prisma.commercialDocumentRender.deleteMany({ where: { organizationId, revision: 2 } });
      await prisma.commercialDocumentRender.deleteMany({ where: { organizationId } });
      await prisma.document.deleteMany({ where: { organizationId } });
      await prisma.establishment.deleteMany({ where: { id: establishmentId } });
      await prisma.organization.deleteMany({ where: { id: organizationId } });
    }
    if (actorId) await prisma.user.deleteMany({ where: { id: actorId } });
    await prisma.$disconnect();
  });

  it('scopes render metadata to its document tenant and rejects snapshot mutation in PostgreSQL', async () => {
    const documentId = randomUUID();
    const renderId = randomUUID();
    const sourceId = randomUUID();
    const snapshot = { source: 'C5 synthetic integration fixture', amount: '5900', currency: 'CDF' };
    const snapshotHash = 'a'.repeat(64);

    await prisma.document.create({ data: {
      id: documentId, organizationId, establishmentId, originalFilename: 'receipt.pdf', mediaType: 'application/pdf', byteSize: 1n,
      storageKey: `fixture/${documentId}`, uploadedByUserId: actorId, status: 'AVAILABLE', checksumSha256: 'b'.repeat(64),
    } });
    await prisma.commercialDocumentRender.create({ data: {
      id: renderId, organizationId, establishmentId, documentId, createdByUserId: actorId, sourceType: 'POS_SALE', sourceId,
      productCode: 'MONARQUE_CONNECT', documentType: 'RECEIPT', format: 'A4', locale: 'fr-CD',
      templateVersion: 'receipt-v1', snapshotVersion: 1, snapshotJson: snapshot, snapshotHash,
      revision: 1, renderedAt: new Date(),
    } });

    await expect(prisma.$executeRaw`UPDATE "commercial_document_renders" SET "snapshot_json" = '{"amount":"1"}'::jsonb WHERE "id" = ${renderId}::uuid`)
      .rejects.toThrow(/immutable/i);
    await expect(prisma.commercialDocumentRender.findUniqueOrThrow({ where: { id: renderId } }))
      .resolves.toMatchObject({ snapshotJson: snapshot, snapshotHash, revision: 1, organizationId });

    const nextDocumentId = randomUUID();
    await prisma.document.create({ data: {
      id: nextDocumentId, organizationId, establishmentId, originalFilename: 'receipt-revision-2.pdf', mediaType: 'application/pdf', byteSize: 1n,
      storageKey: `fixture/${nextDocumentId}`, uploadedByUserId: actorId, status: 'AVAILABLE', checksumSha256: 'c'.repeat(64),
    } });
    await prisma.commercialDocumentRender.create({ data: {
      id: randomUUID(), organizationId, establishmentId, documentId: nextDocumentId, createdByUserId: actorId, sourceType: 'POS_SALE', sourceId,
      productCode: 'MONARQUE_CONNECT', documentType: 'RECEIPT', format: 'A4', locale: 'fr-CD',
      templateVersion: 'receipt-v2', snapshotVersion: 1, snapshotJson: snapshot, snapshotHash: 'd'.repeat(64),
      revision: 2, renderedAt: new Date(), supersedesRenderId: renderId,
    } });

    const otherId = randomUUID();
    try {
      await prisma.organization.create({ data: { id: otherId, businessTypeCode: (await prisma.businessType.findFirstOrThrow({ select: { code: true } })).code, name: 'C5 other fixture', handle: `c5-other-${otherId.slice(0, 8)}`, defaultCurrency: 'CDF' } });
      const otherEstablishmentId = randomUUID();
      await prisma.establishment.create({ data: { id: otherEstablishmentId, organizationId: otherId, code: 'C5-OTHER', name: 'C5 other fixture', type: 'OFFICE' } });
      const otherDocumentId = randomUUID();
      await prisma.document.create({ data: {
        id: otherDocumentId, organizationId: otherId, establishmentId: otherEstablishmentId, originalFilename: 'other.pdf', mediaType: 'application/pdf', byteSize: 1n,
        storageKey: `fixture/${otherDocumentId}`, uploadedByUserId: actorId,
      } });
      await expect(prisma.commercialDocumentRender.create({ data: {
        id: randomUUID(), organizationId: otherId, establishmentId: otherEstablishmentId, documentId: otherDocumentId, createdByUserId: actorId, sourceType: 'POS_SALE',
        sourceId: randomUUID(), productCode: 'MONARQUE_CONNECT', documentType: 'RECEIPT', format: 'A4', locale: 'fr-CD',
        templateVersion: 'receipt-v1', snapshotVersion: 1, snapshotJson: snapshot, snapshotHash,
        revision: 2, renderedAt: new Date(), supersedesRenderId: renderId,
      } })).rejects.toThrow();
    } finally {
      await prisma.organization.deleteMany({ where: { id: otherId } });
    }
  });

  it('persists an immutable render request and enforces actor/source idempotency and bounded leases', async () => {
    const id = randomUUID();
    const sourceId = randomUUID();
    const keyHash = 'e'.repeat(64);
    const snapshotHash = 'f'.repeat(64);
    const snapshot = { version: 1, sourceType: 'POS_SALE', sourceId, organizationId, establishmentId, productCode: 'MONARQUE_CONNECT' };
    await prisma.commercialDocumentRenderJob.create({ data: {
      id, organizationId, establishmentId, createdByUserId: actorId, sourceType: 'POS_SALE', sourceId,
      productCode: 'MONARQUE_CONNECT', documentType: 'RECEIPT', format: 'A4', locale: 'fr-CD',
      templateVersion: 'commercial-receipt-v1', snapshotVersion: 1, snapshotJson: snapshot,
      snapshotHash, idempotencyKeyHash: keyHash, inputHash: 'a'.repeat(64), status: 'REQUESTED',
    } });
    await expect(prisma.$executeRaw`UPDATE "commercial_document_render_jobs" SET "snapshot_json" = '{"version":2}'::jsonb WHERE "id" = ${id}::uuid`)
      .rejects.toThrow(/immutable/i);
    await expect(prisma.commercialDocumentRenderJob.create({ data: {
      id: randomUUID(), organizationId, establishmentId, createdByUserId: actorId, sourceType: 'POS_SALE', sourceId: randomUUID(),
      productCode: 'MONARQUE_CONNECT', documentType: 'RECEIPT', format: 'A4', locale: 'fr-CD',
      templateVersion: 'commercial-receipt-v1', snapshotVersion: 1, snapshotJson: snapshot,
      snapshotHash: 'b'.repeat(64), idempotencyKeyHash: keyHash, inputHash: 'c'.repeat(64), status: 'REQUESTED',
    } })).rejects.toThrow();
    await expect(prisma.commercialDocumentRenderJob.create({ data: {
      id: randomUUID(), organizationId, establishmentId, createdByUserId: randomUUID(), sourceType: 'POS_SALE', sourceId,
      productCode: 'MONARQUE_CONNECT', documentType: 'RECEIPT', format: 'A4', locale: 'fr-CD',
      templateVersion: 'commercial-receipt-v1', snapshotVersion: 1, snapshotJson: snapshot,
      snapshotHash, idempotencyKeyHash: 'd'.repeat(64), inputHash: 'c'.repeat(64), status: 'REQUESTED',
    } })).rejects.toThrow();
    await expect(prisma.$executeRaw`UPDATE "commercial_document_render_jobs" SET "attempt_count" = 9 WHERE "id" = ${id}::uuid`)
      .rejects.toThrow(/check/i);
    await expect(prisma.$executeRaw`UPDATE "commercial_document_render_jobs" SET "lease_token" = ${randomUUID()}::uuid WHERE "id" = ${id}::uuid`)
      .rejects.toThrow(/check/i);
    await expect(prisma.commercialDocumentRenderJob.findUniqueOrThrow({ where: { id } })).resolves.toMatchObject({ status: 'REQUESTED', attemptCount: 0, leaseToken: null });
  });
});
