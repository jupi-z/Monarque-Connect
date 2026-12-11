import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { QuotaService } from '../entitlements/quota.service.js';
import { isProductCode } from '../products/product-code.js';

const MAX_PERIOD_MS = 366 * 24 * 60 * 60 * 1000;

@Injectable()
export class EconomicUsageService {
  constructor(private readonly prisma: PrismaService, private readonly quotas: QuotaService) {}

  async organizationUsage(organizationId: string, fromText: string, toText: string) {
    const from = new Date(fromText);
    const to = new Date(toText);
    if (!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || from >= to || to.getTime() - from.getTime() > MAX_PERIOD_MS) {
      throw new BadRequestException('Usage period must be a valid UTC interval of at most 366 days.');
    }
    if (!await this.prisma.organization.findUnique({ where: { id: organizationId }, select: { id: true } })) {
      throw new NotFoundException('Organization not found');
    }

    const measuredAt = new Date();
    const [products, activeMembers, activeEstablishments, activeItems, activeVariants, currentDocuments, periodDocuments, renders, activeOffers, directCosts,
      salesOrders, invoices, payments, posSales, cashMovements, inventoryMovements] = await Promise.all([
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
        by: ['productCode', 'costCategory', 'currency'],
        where: {
          organizationId, allocationScope: 'DIRECT_ORG_PRODUCT', status: 'VERIFIED',
          periodStart: { gte: from }, periodEnd: { lte: to },
        },
        _sum: { amount: true },
      }),
      this.prisma.salesOrder.groupBy({
        by: ['productCode'],
        where: { organizationId, createdAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
      this.prisma.invoice.groupBy({
        by: ['productCode'],
        where: { organizationId, createdAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
      this.prisma.paymentRecord.groupBy({
        by: ['productCode'],
        where: { organizationId, recordedAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
      this.prisma.posSale.groupBy({
        by: ['productCode'],
        where: { organizationId, confirmedAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
      this.prisma.cashMovement.groupBy({
        by: ['productCode'],
        where: { organizationId, occurredAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
      this.prisma.inventoryMovement.groupBy({
        by: ['productCode'],
        where: { organizationId, occurredAt: { gte: from, lt: to } },
        _count: { _all: true },
      }),
    ]);

    const allocatedSharedCosts = await this.prisma.$queryRaw<Array<{
      productCode: string; costCategory: string; currency: string; amount: Prisma.Decimal;
    }>>`
      SELECT a."product_code" AS "productCode", source."cost_category" AS "costCategory",
             BTRIM(source."currency") AS "currency", SUM(a."amount") AS "amount"
      FROM "economic_cost_allocations" a
      JOIN "economic_cost_records" source ON source."id" = a."source_cost_record_id"
      WHERE a."organization_id" = ${organizationId}::uuid
        AND a."status" = 'VERIFIED'
        AND source."status" = 'VERIFIED'
        AND source."allocation_scope" = 'SHARED_UNALLOCATED'
        AND source."period_start" >= ${from}
        AND source."period_end" <= ${to}
      GROUP BY a."product_code", source."cost_category", BTRIM(source."currency")
      ORDER BY a."product_code", source."cost_category", BTRIM(source."currency")
    `;

    const quotaEntries = await Promise.all(products.map(async ({ code: productCode }) => ({
      productCode,
      quotas: isProductCode(productCode) ? await this.quotas.listForProduct(productCode, organizationId, measuredAt) : [],
    })));
    const quotasByProduct = new Map(quotaEntries.map(({ productCode, quotas }) => [productCode, quotas]));
    const sharedCapacityByCode = new Map<string, { unit: string; limit: string; used: string; available: string }>();
    for (const { quotas } of quotaEntries) {
      for (const quota of quotas) {
        if (quota.quotaCode !== 'MAX_USERS' && quota.quotaCode !== 'MAX_ESTABLISHMENTS') continue;
        const candidate = { unit: quota.unit, limit: quota.limit, used: quota.used, available: quota.available };
        const prior = sharedCapacityByCode.get(quota.quotaCode);
        if (prior && (prior.limit !== candidate.limit || prior.used !== candidate.used || prior.available !== candidate.available)) {
          throw new Error(`Inconsistent shared effective capacity snapshot for ${quota.quotaCode}`);
        }
        sharedCapacityByCode.set(quota.quotaCode, candidate);
      }
    }

    const currentByProduct = new Map(currentDocuments.map((row) => [row.productCode, row]));
    const periodByProduct = new Map(periodDocuments.map((row) => [row.productCode, row]));
    const renderByProduct = new Map(renders.map((row) => [row.productCode, row._count._all]));
    const offersByProduct = new Map(activeOffers.map((row) => [row.productCode, row._count._all]));
    const salesOrdersByProduct = new Map(salesOrders.map((row) => [row.productCode, row._count._all]));
    const invoicesByProduct = new Map(invoices.map((row) => [row.productCode, row._count._all]));
    const paymentsByProduct = new Map(payments.map((row) => [row.productCode, row._count._all]));
    const posSalesByProduct = new Map(posSales.map((row) => [row.productCode, row._count._all]));
    const cashMovementsByProduct = new Map(cashMovements.map((row) => [row.productCode, row._count._all]));
    const inventoryMovementsByProduct = new Map(inventoryMovements.map((row) => [row.productCode, row._count._all]));

    const measurementCoverage = [
      {
        metricCode: 'ACTIVE_MEMBERS', status: 'MEASURED', scope: 'ORGANIZATION_SHARED', measurementWindow: 'AS_OF_MEASURED_AT',
        source: 'Membership rows with status ACTIVE', limitation: 'Current count only; no historical membership timeline is inferred.',
      },
      {
        metricCode: 'ACTIVE_ESTABLISHMENTS', status: 'MEASURED', scope: 'ORGANIZATION_SHARED', measurementWindow: 'AS_OF_MEASURED_AT',
        source: 'Establishment rows with status ACTIVE', limitation: 'Current count only; no historical establishment timeline is inferred.',
      },
      {
        metricCode: 'ACTIVE_CATALOG_ITEMS_AND_VARIANTS', status: 'MEASURED', scope: 'ORGANIZATION_SHARED', measurementWindow: 'AS_OF_MEASURED_AT',
        source: 'Active Item and ItemVariant rows for the organization', limitation: 'Counts are organization-level and do not estimate hosting cost or provider-billed capacity.',
      },
      {
        metricCode: 'LOGICAL_DOCUMENT_STORAGE', status: 'MEASURED', scope: 'PRODUCT', measurementWindow: 'AS_OF_MEASURED_AT_AND_REQUESTED_PERIOD',
        source: 'Available, non-revoked Document.byteSize grouped by persisted productCode', limitation: 'Logical metadata bytes only; excludes provider object versions, backups, multipart fragments, egress, and provider billing units.',
      },
      {
        metricCode: 'COMMERCIAL_DOCUMENT_RENDERS', status: 'MEASURED', scope: 'PRODUCT', measurementWindow: 'REQUESTED_PERIOD_UTC',
        source: 'CommercialDocumentRender rows grouped by persisted productCode and renderedAt', limitation: 'Render counts do not measure CPU time, memory, provider charges, or successful customer delivery.',
      },
      {
        metricCode: 'BUSINESS_ACTIVITY_ROWS', status: 'MEASURED', scope: 'PRODUCT', measurementWindow: 'REQUESTED_PERIOD_UTC',
        source: 'Canonical SalesOrder, Invoice, PaymentRecord, PosSale, CashMovement, and InventoryMovement rows', limitation: 'Separate entity counts are workload indicators, not unique operations, revenue, or costs.',
      },
      {
        metricCode: 'EFFECTIVE_QUOTA_CONSUMPTION', status: 'MEASURED', scope: 'PRODUCT_AND_ORGANIZATION_SHARED', measurementWindow: 'AS_OF_MEASURED_AT',
        source: 'Canonical QuotaService using currently effective subscriptions', limitation: 'Current state only; it is not a historical quota snapshot and excludes draft plan versions.',
      },
      {
        metricCode: 'VERIFIED_PROVIDER_COST_EVIDENCE', status: directCosts.length || allocatedSharedCosts.length ? 'PARTIALLY_MEASURED' : 'NOT_MEASURED', scope: 'PRODUCT_AND_ORGANIZATION_SHARED', measurementWindow: 'REQUESTED_PERIOD_UTC',
        source: 'Manually entered, independently reviewed direct records and verified shared-cost allocations', limitation: 'Evidence completeness and provider statements are not automatically verified; platform overhead and unallocated shared costs are excluded.',
      },
      ...[
        ['THIRD_PARTY_API_REQUESTS', 'No canonical tenant-attributed outbound third-party request ledger is implemented.'],
        ['COMPUTE_TIME', 'No tenant/product-attributed CPU or memory time meter is implemented.'],
        ['NETWORK_EGRESS', 'No provider-billed, tenant-attributed egress meter is available.'],
        ['BACKUPS', 'Backup provider usage and cost are not ingested into this report.'],
        ['PROVIDER_BILLED_STORAGE', 'Provider-billed storage, versions, and overhead are not measured by logical document bytes.'],
        ['B2B_NETWORK_USAGE', 'No complete tenant-attributed B2B usage meter is implemented.'],
      ].map(([metricCode, limitation]) => ({
        metricCode, status: 'NOT_MEASURED', scope: 'PLATFORM_OR_TENANT', measurementWindow: 'NOT_AVAILABLE',
        source: 'No verified canonical measurement source is currently connected', limitation,
      })),
    ];

    return {
      schemaVersion: 6,
      organizationId,
      measuredAt: measuredAt.toISOString(),
      period: { from: from.toISOString(), toExclusive: to.toISOString() },
      sharedOrganizationResources: {
        attribution: 'ORGANIZATION_SHARED',
        activeMembers,
        activeEstablishments,
        activeCanonicalItems: activeItems,
        activeVariants,
        currentEffectiveCapacityLimits: {
          attribution: 'ORGANIZATION_SHARED_EFFECTIVE_CAPACITY',
          quotas: [...sharedCapacityByCode.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([quotaCode, quota]) => ({
            quotaCode,
            ...quota,
          })),
          interpretation: 'Only capacities returned by current effective product plans are included. Missing definitions are not interpreted as unlimited.',
        },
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
          businessActivityRecordsInPeriod: {
            salesOrdersCreated: salesOrdersByProduct.get(productCode) ?? 0,
            invoicesCreated: invoicesByProduct.get(productCode) ?? 0,
            paymentsRecorded: paymentsByProduct.get(productCode) ?? 0,
            posSalesConfirmed: posSalesByProduct.get(productCode) ?? 0,
            cashMovementsOccurred: cashMovementsByProduct.get(productCode) ?? 0,
            inventoryMovementsOccurred: inventoryMovementsByProduct.get(productCode) ?? 0,
            attribution: 'PRODUCT_SCOPED_CANONICAL_ROWS',
            interpretation: 'Entity counts are separate workload indicators; do not sum them into unique operations or infer revenue or provider cost.',
          },
          effectiveQuotaUsage: {
            asOf: measuredAt.toISOString(),
            attribution: 'CURRENT_EFFECTIVE_PRODUCT_SUBSCRIPTION',
            trackedQuotas: (quotasByProduct.get(productCode) ?? [])
              .filter(({ quotaCode }) => quotaCode !== 'MAX_USERS' && quotaCode !== 'MAX_ESTABLISHMENTS' && quotaCode !== 'MAX_DOCUMENT_FILE_BYTES')
              .map(({ quotaCode, unit, mode, limit, used, reserved, available, periodKey }) => ({ quotaCode, unit, mode, limit, used, reserved, available, periodKey })),
            perFileLimits: (quotasByProduct.get(productCode) ?? [])
              .filter(({ quotaCode }) => quotaCode === 'MAX_DOCUMENT_FILE_BYTES')
              .map(({ quotaCode, unit, limit }) => ({ quotaCode, unit, maximum: limit })),
            interpretation: 'Only quotas returned by the effective subscription at asOf are shown. Draft plans are excluded; tracked consumption comes from the canonical quota service, while per-file maxima are not aggregate usage.',
          },
        };
      }),
      providerCosts: {
        status: directCosts.length || allocatedSharedCosts.length ? 'PARTIALLY_MEASURED' : 'NOT_MEASURED',
        coverage: 'DIRECT_VERIFIED_AND_INDEPENDENTLY_VERIFIED_SHARED_ALLOCATIONS; platform overhead and unallocated shared costs are excluded',
        verifiedDirectCosts: directCosts.map((row) => ({ productCode: row.productCode, costCategory: row.costCategory, currency: row.currency.trim(), amount: (row._sum.amount ?? 0).toFixed(6) })),
        verifiedAllocatedSharedCosts: allocatedSharedCosts.map((row) => ({ productCode: row.productCode, costCategory: row.costCategory, currency: row.currency, amount: row.amount.toFixed(6) })),
        reason: directCosts.length || allocatedSharedCosts.length
          ? 'Only independently reviewed direct records and shared-cost allocations fully contained in the requested period are included; source evidence is manual and coverage remains incomplete.'
          : 'No independently verified direct provider cost records cover the complete requested interval.',
      },
      contributionMargin: {
        status: 'NOT_MEASURED',
        reason: 'Revenue collection and attributed provider costs are not both measured.',
      },
      measurementCoverage,
      unmeasuredResources: measurementCoverage.filter(({ status }) => status === 'NOT_MEASURED').map(({ metricCode }) =>
        metricCode === 'THIRD_PARTY_API_REQUESTS' ? 'API_REQUESTS' : metricCode),
    };
  }
}
