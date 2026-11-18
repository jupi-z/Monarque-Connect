import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type AuditAction, type PublicCatalogPublicationStatus } from '@prisma/client';
import type { AuthPrincipal, ProductAuthorizationContext } from '../auth/auth.types.js';
import { PrismaService } from '../database/prisma.service.js';
import { EffectiveEntitlementsService } from '../entitlements/effective-entitlements.service.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { isProductCode, type ProductCode } from '../products/product-code.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import type { PublicCatalogListQuery, PublishCatalogOfferDto } from './public-catalog.dto.js';

const PUBLICATION_PERMISSION = 'catalog:publication:manage' as const;
const PUBLISH_OPERATION = 'PUBLIC_CATALOG_OFFER_PUBLISH';
const UNPUBLISH_OPERATION = 'PUBLIC_CATALOG_OFFER_UNPUBLISH';
type PublicCursor = { organizationId: string; productCode: string; establishmentId: string; publishedAt: string; id: string };

@Injectable()
export class PublicCatalogService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entitlements: EffectiveEntitlementsService,
    private readonly authorization: AuthorizationService,
    private readonly outbox: PrismaOutboxWriter,
    private readonly config: ConfigService,
  ) {}

  async list(productCode: string, organizationId: string, establishmentId: string, query: PublicCatalogListQuery): Promise<unknown> {
    const product = this.product(productCode);
    const evaluatedAt = new Date();
    await this.assertPublicScope(organizationId, product, evaluatedAt);
    this.cursorSecret();
    const cursor = query.cursor ? this.decodeCursor(query.cursor, organizationId, product, establishmentId) : undefined;
    const channelCode = query.channelCode?.trim().toUpperCase();
    if (channelCode && !/^[A-Z][A-Z0-9_]{0,47}$/.test(channelCode)) throw new BadRequestException('channelCode is invalid');

    const rows = await this.prisma.publicCatalogPublication.findMany({
      where: {
        organizationId,
        productCode: product,
        establishmentId,
        status: 'PUBLISHED',
        establishment: { is: { status: 'ACTIVE' } },
        offer: { is: {
          status: 'ACTIVE',
          item: { is: { active: true } },
          sellUnit: { is: { active: true } },
          priceVersions: { some: {
            effectiveFrom: { lte: evaluatedAt },
            currency: { is: { active: true } },
            priceUnit: { is: { active: true } },
          } },
          AND: [
            { OR: [{ establishmentId: null }, { establishmentId }] },
            ...(channelCode ? [{ OR: [{ channelCode: null }, { channelCode }] }] : []),
            { OR: [{ variantId: null }, { variant: { is: { active: true } } }] },
          ],
        } },
        ...(cursor ? { OR: [
          { publishedAt: { gt: new Date(cursor.publishedAt) } },
          { publishedAt: new Date(cursor.publishedAt), id: { gt: cursor.id } },
        ] } : {}),
      },
      orderBy: [{ publishedAt: 'asc' }, { id: 'asc' }],
      take: query.limit + 1,
      select: {
        id: true, publishedAt: true, updatedAt: true,
        offer: { select: { id: true, displayName: true, sellUnitCode: true } },
      },
    });
    const page = rows.slice(0, query.limit);
    const prices = await this.currentPrices(organizationId, product, page.map((row) => row.offer.id), evaluatedAt);
    const priceByOffer = new Map<string, PublicPrice[]>();
    for (const price of prices) {
      const bucket = priceByOffer.get(price.offerId) ?? [];
      bucket.push({ amount: price.amount.toFixed(8), currencyCode: price.currencyCode, priceUnitCode: price.priceUnitCode, version: price.version });
      priceByOffer.set(price.offerId, bucket);
    }
    const items = page.flatMap((row) => {
      const current = priceByOffer.get(row.offer.id) ?? [];
      if (!current.length || !row.offer.displayName?.trim()) return [];
      return [this.serialize(row, current)];
    });
    const last = rows.length > query.limit ? page.at(-1) : undefined;
    return {
      items,
      nextCursor: last ? this.encodeCursor({ organizationId, productCode: product, establishmentId, publishedAt: last.publishedAt.toISOString(), id: last.id }) : null,
    };
  }

  async get(productCode: string, organizationId: string, establishmentId: string, offerId: string): Promise<unknown> {
    const product = this.product(productCode);
    const evaluatedAt = new Date();
    await this.assertPublicScope(organizationId, product, evaluatedAt);
    const row = await this.prisma.publicCatalogPublication.findFirst({
      where: {
        organizationId, productCode: product, establishmentId, status: 'PUBLISHED',
        establishment: { is: { status: 'ACTIVE' } },
        offer: { is: {
          id: offerId, status: 'ACTIVE', item: { is: { active: true } }, sellUnit: { is: { active: true } },
          priceVersions: { some: { effectiveFrom: { lte: evaluatedAt }, currency: { is: { active: true } }, priceUnit: { is: { active: true } } } },
          AND: [{ OR: [{ establishmentId: null }, { establishmentId }] }, { OR: [{ variantId: null }, { variant: { is: { active: true } } }] }],
        } },
      },
      select: { id: true, publishedAt: true, updatedAt: true, offer: { select: { id: true, displayName: true, sellUnitCode: true } } },
    });
    if (!row || !row.offer.displayName?.trim()) throw new NotFoundException('Public offer not found');
    const prices = await this.currentPrices(organizationId, product, [offerId], evaluatedAt);
    if (!prices.length) throw new NotFoundException('Public offer not found');
    return this.serialize(row, prices.map((price) => ({ amount: price.amount.toFixed(8), currencyCode: price.currencyCode, priceUnitCode: price.priceUnitCode, version: price.version })));
  }

  async publish(principal: AuthPrincipal, organizationId: string, offerId: string, establishmentId: string, input: PublishCatalogOfferDto, rawKey?: string): Promise<unknown> {
    const key = this.requireKey(rawKey);
    const candidate = await this.prisma.commercialOffer.findFirst({ where: { id: offerId, organizationId }, select: { productCode: true } });
    if (!candidate || !isProductCode(candidate.productCode)) throw new NotFoundException('Commercial offer not found');
    const productCode = candidate.productCode;
    const payloadHash = this.hash({ organizationId, productCode, offerId, establishmentId, expectedOfferVersion: input.expectedOfferVersion });
    await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CATALOG', PUBLICATION_PERMISSION);

    return this.prisma.$transaction(async (tx) => {
      const context = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CATALOG', PUBLICATION_PERMISSION);
      await this.lockCommandKey(tx, organizationId, principal.userId, PUBLISH_OPERATION, key);
      const offer = await this.lockOffer(tx, organizationId, productCode, offerId);
      await this.assertEstablishment(tx, context, establishmentId);
      if (offer.establishmentId && offer.establishmentId !== establishmentId) throw new NotFoundException('Commercial offer not found');
      if (offer.version !== input.expectedOfferVersion) throw new ConflictException('Commercial offer version changed');
      if (offer.status !== 'ACTIVE' || !offer.item.active || !offer.sellUnit.active || (offer.variantId && !offer.variant?.active)
        || !offer.displayName?.trim()) {
        throw new ConflictException('Publication requires an active offer, active catalog references, and an explicit public display name');
      }
      const evaluatedAt = new Date();
      const hasCurrentPrice = await tx.commercialPriceVersion.findFirst({
        where: { organizationId, productCode, offerId, effectiveFrom: { lte: evaluatedAt }, currency: { is: { active: true } }, priceUnit: { is: { active: true } } },
        select: { id: true },
      });
      if (!hasCurrentPrice) throw new ConflictException('Offer requires at least one current active commercial price');

      const receipt = await this.receipt(tx, organizationId, principal.userId, PUBLISH_OPERATION, key, payloadHash);
      if (receipt) {
        const publication = await tx.publicCatalogPublication.findFirst({ where: { id: receipt.resourceId, organizationId, productCode, status: 'PUBLISHED' }, select: this.publicationSelect });
        if (!publication) throw new ConflictException('Publication command was already completed and is no longer active');
        return this.serializePublication(publication);
      }

      const existing = await tx.publicCatalogPublication.findUnique({ where: { organizationId_productCode_offerId_establishmentId: { organizationId, productCode, offerId, establishmentId } }, select: this.publicationSelect });
      const publication = existing
        ? existing.status === 'PUBLISHED' ? existing : await tx.publicCatalogPublication.update({
          where: { id: existing.id }, data: { status: 'PUBLISHED', publishedByUserId: principal.userId, publishedAt: evaluatedAt, unpublishedAt: null, version: { increment: 1 } }, select: this.publicationSelect,
        })
        : await tx.publicCatalogPublication.create({ data: { id: randomUUID(), organizationId, productCode, offerId, establishmentId, publishedByUserId: principal.userId, publishedAt: evaluatedAt }, select: this.publicationSelect });
      await tx.catalogCommandReceipt.create({ data: { id: randomUUID(), organizationId, actorUserId: principal.userId, operation: PUBLISH_OPERATION, idempotencyKey: key, payloadHash, resourceType: 'PublicCatalogPublication', resourceId: publication.id } });
      if (!existing || existing.status !== 'PUBLISHED') await this.recordChange(tx, context, principal, publication, 'PUBLISHED', payloadHash);
      return this.serializePublication(publication);
    });
  }

  async unpublish(principal: AuthPrincipal, organizationId: string, offerId: string, establishmentId: string, rawKey?: string): Promise<void> {
    const key = this.requireKey(rawKey);
    const candidate = await this.prisma.commercialOffer.findFirst({ where: { id: offerId, organizationId }, select: { productCode: true } });
    if (!candidate || !isProductCode(candidate.productCode)) throw new NotFoundException('Commercial offer not found');
    const productCode = candidate.productCode;
    const payloadHash = this.hash({ organizationId, productCode, offerId, establishmentId });
    await this.authorization.requireModuleForProduct(principal, organizationId, productCode, 'CATALOG', PUBLICATION_PERMISSION);
    await this.prisma.$transaction(async (tx) => {
      const context = await this.authorization.requireModuleForProductInTransaction(tx, principal, organizationId, productCode, 'CATALOG', PUBLICATION_PERMISSION);
      await this.lockCommandKey(tx, organizationId, principal.userId, UNPUBLISH_OPERATION, key);
      await this.lockOffer(tx, organizationId, productCode, offerId);
      await this.assertEstablishment(tx, context, establishmentId);
      const receipt = await this.receipt(tx, organizationId, principal.userId, UNPUBLISH_OPERATION, key, payloadHash);
      if (receipt) return;
      const existing = await tx.publicCatalogPublication.findUnique({ where: { organizationId_productCode_offerId_establishmentId: { organizationId, productCode, offerId, establishmentId } }, select: this.publicationSelect });
      if (!existing || existing.status === 'UNPUBLISHED') {
        await tx.catalogCommandReceipt.create({ data: { id: randomUUID(), organizationId, actorUserId: principal.userId, operation: UNPUBLISH_OPERATION, idempotencyKey: key, payloadHash, resourceType: 'PublicCatalogPublication', resourceId: existing?.id ?? offerId } });
        return;
      }
      const publication = await tx.publicCatalogPublication.update({ where: { id: existing.id }, data: { status: 'UNPUBLISHED', unpublishedAt: new Date(), version: { increment: 1 } }, select: this.publicationSelect });
      await tx.catalogCommandReceipt.create({ data: { id: randomUUID(), organizationId, actorUserId: principal.userId, operation: UNPUBLISH_OPERATION, idempotencyKey: key, payloadHash, resourceType: 'PublicCatalogPublication', resourceId: publication.id } });
      await this.recordChange(tx, context, principal, publication, 'UNPUBLISHED', payloadHash);
    });
  }

  private async assertPublicScope(organizationId: string, productCode: ProductCode, at: Date): Promise<void> {
    const organization = await this.prisma.organization.findFirst({ where: { id: organizationId, status: 'ACTIVE' }, select: { id: true } });
    if (!organization) throw new NotFoundException('Public catalog not found');
    const product = await this.prisma.productCatalog.findFirst({ where: { code: productCode, active: true }, select: { code: true } });
    if (!product) throw new NotFoundException('Public catalog not found');
    const projection = await this.entitlements.resolveForProduct(organizationId, productCode, at);
    if (!projection.modules.some((module) => module.code === 'CATALOG' && module.allowed)) throw new NotFoundException('Public catalog not found');
  }

  private async currentPrices(organizationId: string, productCode: string, offerIds: string[], at: Date) {
    if (!offerIds.length) return [];
    return this.prisma.$queryRaw<Array<{ offerId: string; amount: Prisma.Decimal; currencyCode: string; priceUnitCode: string; version: number }>>(Prisma.sql`
      SELECT DISTINCT ON (price.offer_id, price.currency_code)
        price.offer_id AS "offerId", price.amount, price.currency_code AS "currencyCode",
        price.price_unit_code AS "priceUnitCode", price.version
      FROM commercial_price_versions AS price
      INNER JOIN currency_definitions AS currency ON currency.code = price.currency_code AND currency.active = TRUE
      INNER JOIN measure_units AS unit ON unit.code = price.price_unit_code AND unit.active = TRUE
      WHERE price.organization_id = ${organizationId}::uuid
        AND price.product_code = ${productCode}
        AND price.offer_id IN (${Prisma.join(offerIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND price.effective_from <= ${at}
      ORDER BY price.offer_id ASC, price.currency_code ASC, price.effective_from DESC, price.version DESC
    `);
  }

  private serialize(row: { id: string; publishedAt: Date; updatedAt: Date; offer: { id: string; displayName: string | null; sellUnitCode: string } }, prices: PublicPrice[]): unknown {
    return { publicationId: row.id, offerId: row.offer.id, displayName: row.offer.displayName?.trim() ?? '', sellUnitCode: row.offer.sellUnitCode, prices, publishedAt: row.publishedAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
  }

  private async lockOffer(tx: Prisma.TransactionClient, organizationId: string, productCode: string, offerId: string) {
    const rows = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM "commercial_offers" WHERE id = ${offerId}::uuid AND organization_id = ${organizationId}::uuid AND product_code = ${productCode} FOR UPDATE`);
    if (rows.length !== 1) throw new NotFoundException('Commercial offer not found');
    const offer = await tx.commercialOffer.findFirst({ where: { id: offerId, organizationId, productCode }, select: {
      id: true, productCode: true, establishmentId: true, status: true, version: true, variantId: true, displayName: true,
      item: { select: { active: true } }, variant: { select: { active: true } }, sellUnit: { select: { active: true } },
    } });
    if (!offer) throw new NotFoundException('Commercial offer not found');
    return offer;
  }

  private async lockCommandKey(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, operation: string, key: string): Promise<void> {
    const lockName = `${organizationId}:${actorUserId}:${operation}:${key}`;
    await tx.$executeRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${lockName}, 0))`);
  }

  private async assertEstablishment(tx: Prisma.TransactionClient, context: ProductAuthorizationContext, establishmentId: string): Promise<void> {
    const establishment = await tx.establishment.findFirst({ where: { id: establishmentId, organizationId: context.organizationId, status: 'ACTIVE' }, select: { id: true } });
    if (!establishment || (context.scopeMode === 'SELECTED_ESTABLISHMENTS' && !context.establishmentIds.includes(establishmentId))) throw new NotFoundException('Establishment not found');
  }

  private async receipt(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, operation: string, idempotencyKey: string, payloadHash: string) {
    const receipt = await tx.catalogCommandReceipt.findUnique({ where: { organizationId_actorUserId_operation_idempotencyKey: { organizationId, actorUserId, operation, idempotencyKey } }, select: { id: true, payloadHash: true, resourceType: true, resourceId: true } });
    if (receipt && (receipt.payloadHash !== payloadHash || receipt.resourceType !== 'PublicCatalogPublication')) throw new ConflictException('Idempotency key was used for a different command');
    return receipt;
  }

  private async recordChange(tx: Prisma.TransactionClient, context: ProductAuthorizationContext, principal: AuthPrincipal, publication: { id: string; offerId: string; establishmentId: string; version: number }, status: PublicCatalogPublicationStatus, payloadHash: string): Promise<void> {
    const eventContext = currentEventContext();
    const request = eventContext?.requestId ? { requestId: eventContext.requestId, correlationId: eventContext.correlationId } : createRequestContext();
    await tx.auditEvent.create({ data: {
      id: randomUUID(), action: 'CATALOG_OFFER_PUBLICATION_CHANGED' satisfies AuditAction, actorUserId: principal.userId, organizationId: context.organizationId,
      targetType: 'PublicCatalogPublication', targetId: publication.id, requestId: request.requestId, correlationId: request.correlationId,
      metadataJson: { productCode: context.productCode, offerId: publication.offerId, establishmentId: publication.establishmentId, status, version: publication.version, commandPayloadHash: payloadHash },
    } });
    await this.outbox.enqueue(tx, createDomainEvent({
      eventType: 'catalog.offer_publication.changed', eventVersion: 1, occurredAt: new Date().toISOString(),
      actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'PublicCatalogPublication', id: publication.id }, organizationId: context.organizationId,
      productCode: context.productCode, correlationId: request.correlationId, ...(request.requestId ? { requestId: request.requestId } : {}),
      dataClassification: 'CONFIDENTIAL', purpose: 'public-catalog-publication',
      payload: { productCode: context.productCode, offerId: publication.offerId, establishmentId: publication.establishmentId, status, version: publication.version, commandPayloadHash: payloadHash },
    }));
  }

  private product(value: string): ProductCode { if (!isProductCode(value)) throw new NotFoundException('Public catalog not found'); return value; }
  private requireKey(value?: string): string { if (!value?.trim() || value.trim().length < 16 || value.length > 200 || /[\r\n]/.test(value)) throw new BadRequestException('Idempotency-Key is required and invalid'); return value.trim(); }
  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
  private encodeCursor(value: PublicCursor): string {
    const payload = Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
    const signature = createHmac('sha256', this.cursorSecret()).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  }

  private decodeCursor(value: string, organizationId: string, productCode: string, establishmentId: string): PublicCursor {
    try {
      const [payload, encodedSignature, ...extra] = value.split('.');
      if (!payload || !encodedSignature || extra.length > 0 || !/^[A-Za-z0-9_-]+$/.test(payload) || !/^[A-Za-z0-9_-]{43}$/.test(encodedSignature)) throw new Error('invalid');
      const suppliedSignature = Buffer.from(encodedSignature, 'base64url');
      if (suppliedSignature.toString('base64url') !== encodedSignature) throw new Error('invalid');
      const expectedSignature = createHmac('sha256', this.cursorSecret()).update(payload).digest();
      if (suppliedSignature.length !== expectedSignature.length || !timingSafeEqual(suppliedSignature, expectedSignature)) throw new Error('invalid');
      const decodedPayload = Buffer.from(payload, 'base64url');
      if (decodedPayload.toString('base64url') !== payload) throw new Error('invalid');
      const cursor = JSON.parse(decodedPayload.toString('utf8')) as Partial<PublicCursor>;
      if (cursor.organizationId !== organizationId || cursor.productCode !== productCode || cursor.establishmentId !== establishmentId
        || typeof cursor.publishedAt !== 'string' || Number.isNaN(Date.parse(cursor.publishedAt))
        || new Date(cursor.publishedAt).toISOString() !== cursor.publishedAt
        || typeof cursor.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(cursor.id)) throw new Error('invalid');
      return cursor as PublicCursor;
    } catch (error) {
      if (error instanceof ServiceUnavailableException) throw error;
      throw new BadRequestException('Cursor is invalid or belongs to another public scope');
    }
  }

  private cursorSecret(): string {
    const secret = this.config.get<string>('PUBLIC_CATALOG_CURSOR_SECRET')?.trim();
    if (!secret || Buffer.byteLength(secret, 'utf8') < 32 || secret.startsWith('CHANGE_ME')) {
      throw new ServiceUnavailableException('Public catalog pagination is not configured');
    }
    return secret;
  }

  private readonly publicationSelect = { id: true, organizationId: true, productCode: true, offerId: true, establishmentId: true, status: true, publishedAt: true, unpublishedAt: true, version: true } as const;
  private serializePublication(value: { id: string; organizationId: string; productCode: string; offerId: string; establishmentId: string; status: PublicCatalogPublicationStatus; publishedAt: Date }): unknown {
    return { publicationId: value.id, organizationId: value.organizationId, productCode: value.productCode, offerId: value.offerId, establishmentId: value.establishmentId, status: value.status, publishedAt: value.publishedAt.toISOString() };
  }
}

type PublicPrice = { amount: string; currencyCode: string; priceUnitCode: string; version: number };
