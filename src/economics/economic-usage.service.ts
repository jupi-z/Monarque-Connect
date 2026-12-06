import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';

const MAX_PERIOD_MS = 366 * 24 * 60 * 60 * 1000;

@Injectable()
export class EconomicUsageService {
  constructor(private readonly prisma: PrismaService) {}

  async organizationUsage(organizationId: string, fromText: string, toText: string) {
    const from = new Date(fromText);
    const to = new Date(toText);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to || to.getTime() - from.getTime() > MAX_PERIOD_MS) {
      throw new BadRequestException('Usage period must be a valid UTC interval of at most 366 days.');
    }
    if (!await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } })) {
      throw new NotFoundException('Organization not found');
    }

    const [products, activeMembers, activeEstablishments, activeItems, activeVariants, currentDocuments, periodDocuments, renders, activeOffers, directCosts] = await Promise.all([
      this.prisma.productCatalog.findMany({ select: { code: true }, orderBy: { code: 'asc' } }),
      this.prisma.membership.count({ where: { organizationId, status: 'ACTIVE' } }),
      this.prisma.establishment.count({ where: { organizationId, status: 'ACTIVE' } }),
      this.prisma.item.count({ where: { organizationId, active: true } }),
      this.prisma.itemVariant.count({ where: { organizationId, active: true, item: { active: true } } }),
      this.prisma.document.groupBy({
        by: ['productCode'],
        where: { organizationId, status: 'AVAILABLE', revokedAt: null },
        _count: { _all: true },
        _sum: { byteSize: true },
      }),
      this.prisma.document.groupBy({
        by: ['productCode'],
        where: { organizationId, status: 'AVAILABLE', revokedAt: null, createdAt: { gte: from, lt: to } },
        _count: { _all: true },
        _sum: { byteSize: true },
      }),
      this.prisma.commercialDocumentRender.groupBy({
        by: ['productCode'],
        where: { organizationId, renderedAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
      this.prisma.commercialOffer.groupBy({
        by: ['productCode'],
        where: { organizationId, status: 'ACTIVE' },
        _count: { _all: true },
      }),
      this.prisma.economicCostRecord.groupBy({
        by: ['productCode', 'currency'],
        where: {
          organizationId, allocationScope: 'DIRECT_ORG_PRODUCT', status: 'VERIFIED',
          periodStart: { gte: from }, periodEnd: { lte: to },
        },
        _sum: { amount: true },
      }),
    ]);

    const currentByProduct = new Map(currentDocuments.map((row) => [row.productCode, row]));
    const periodByProduct = new Map(periodDocuments.map((row) => [row.productCode, row]));
    const renderByProduct = new Map(renders.map((row) => [row.productCode, row._count._all]));
    const offersByProduct = new Map(activeOffers.map((row) => [row.productCode, row._count._all]));

    return {
      schemaVersion: 1,
      organizationId,
      measuredAt: new Date().toISOString(),
      period: { from: from.toISOString(), toExclusive: to.toISOString() },
      sharedOrganizationResources: {
        attribution: 'ORGANIZATION_SHARED',
        activeMembers,
        activeEstablishments,
        activeCanonicalItems: activeItems,
        activeVariants,
      },
      byProduct: products.map(({ code: productCode }) => {
        const storage = currentByProduct.get(productCode);
        const uploaded = periodByProduct.get(productCode);
        return {
          productCode,
          currentAvailableDocumentStorage: {
            objectCount: storage?._count._all ?? 0,
            bytes: (storage?._sum.byteSize ?? 0n).toString(),
            unit: 'BYTE_SI',
          },
          availableDocumentsCreatedInPeriod: {
            objectCount: uploaded?._count._all ?? 0,
            bytes: (uploaded?._sum.byteSize ?? 0n).toString(),
            unit: 'BYTE_SI',
          },
          commercialDocumentsRenderedInPeriod: renderByProduct.get(productCode) ?? 0,
          activeOffers: offersByProduct.get(productCode) ?? 0,
        };
      }),
      providerCosts: {
        status: directCosts.length ? 'PARTIALLY_MEASURED' : 'NOT_MEASURED',
        coverage: 'DIRECT_VERIFIED_ONLY; shared costs and platform overhead are not allocated',
        verifiedDirectCosts: directCosts.map((row) => ({ productCode: row.productCode, currency: row.currency.trim(), amount: (row._sum.amount ?? 0).toFixed(6) })),
        reason: directCosts.length
          ? 'Only independently verified, directly attributable records fully contained in the requested period are included; other cost coverage is incomplete.'
          : 'No independently verified direct provider cost records cover the complete requested interval.',
      },
      contributionMargin: {
        status: 'NOT_MEASURED',
        reason: 'Revenue collection and attributed provider costs are not both measured.',
      },
      unmeasuredResources: ['API_REQUESTS', 'COMPUTE_TIME', 'NETWORK_EGRESS', 'BACKUPS', 'PROVIDER_BILLED_STORAGE', 'B2B_NETWORK_USAGE'],
    };
  }
}
