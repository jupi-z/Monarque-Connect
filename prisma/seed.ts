import { PrismaPg } from "@prisma/adapter-pg";
import { Prisma, PrismaClient } from "@prisma/client";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const connectionString =
  process.env.DATABASE_URL ??
  "postgresql://postgres:postgres@localhost:5432/monarque_connect";

const businessTypes = [
  {
    code: "COMMERCE_DISTRIBUTION",
    name: "Commerce & distribution",
    sortOrder: 10,
  },
  { code: "SERVICE_PROVIDER", name: "Service provider", sortOrder: 20 },
  { code: "MINING_SUPPLIER_B2B", name: "Mining supplier / B2B", sortOrder: 30 },
  { code: "SMALL_INDUSTRY", name: "Small industry", sortOrder: 40 },
  { code: "OTHER", name: "Other activity", sortOrder: 50 },
] as const;

const businessTypePresets = {
  COMMERCE_DISTRIBUTION: ['CATALOG', 'SALES', 'INVENTORY', 'CASH'],
  SERVICE_PROVIDER: ['CRM', 'PROJECTS', 'EXPENSES', 'DOCUMENTS'],
  MINING_SUPPLIER_B2B: ['CATALOG', 'PURCHASES', 'INVENTORY', 'EXPENSES'],
  SMALL_INDUSTRY: ['CATALOG', 'PURCHASES', 'INVENTORY', 'PROJECTS'],
  OTHER: ['CATALOG', 'CRM'],
} as const;

const modules = [
  ["AUTH", "Authentication", "Core", true, []],
  ["ORGANIZATION", "Organizations", "Core", true, []],
  ["ESTABLISHMENTS", "Establishments", "Core", true, []],
  ["MEMBERSHIPS", "Memberships", "Core", true, []],
  ["PLATFORM_SECURITY", "Platform security", "Core", true, []],
  ["DATA_PORTABILITY", "Data portability", "Core", true, []],
  ["CATALOG", "Catalog", "Business OS / Network", false, []],
  ["CRM", "CRM", "Business OS", false, []],
  ["SALES", "Sales", "Business OS", false, ["CATALOG"]],
  ["PURCHASES", "Purchases", "Business OS", false, ["CATALOG"]],
  ["INVENTORY", "Inventory", "Business OS", false, ["CATALOG"]],
  ["EXPENSES", "Expenses", "Business OS", false, []],
  ["CASH", "Cash", "Business OS", false, []],
  ["PROJECTS", "Projects", "Business OS", false, []],
  ["DOCUMENTS", "Documents", "Business OS", false, []],
  ["NETWORK_PROFILE", "Network profile", "Network", false, []],
  ["NETWORK_TRUST", "Network trust", "Network", false, ["NETWORK_PROFILE"]],
  ["NETWORK_DISCOVERY", "Network discovery", "Network", false, []],
  [
    "NETWORK_CONNECTIONS",
    "Network connections",
    "Network",
    false,
    ["NETWORK_DISCOVERY"],
  ],
  [
    "NETWORK_INQUIRIES",
    "Network inquiries",
    "Network",
    false,
    ["NETWORK_PROFILE"],
  ],
  ["MESSAGING", "Messaging", "Network", false, ["NETWORK_CONNECTIONS"]],
  ["INTELLIGENCE_BASIC", "Basic intelligence", "Intelligence", false, []],
] as const;

const connectModules = [
  "NETWORK_PROFILE",
  "NETWORK_TRUST",
  "NETWORK_DISCOVERY",
  "NETWORK_CONNECTIONS",
  "NETWORK_INQUIRIES",
  "MESSAGING",
  "CATALOG",
];
const operationsModules = [
  ...connectModules,
  "CRM",
  "SALES",
  "EXPENSES",
  "DOCUMENTS",
  "INTELLIGENCE_BASIC",
];
const businessModules = [
  ...operationsModules,
  "PURCHASES",
  "INVENTORY",
  "CASH",
  "PROJECTS",
];
const plans = [
  {
    code: "CONNECT",
    name: "Connect",
    description: "Visibility, catalog and opportunities.",
    modules: connectModules,
    maxUsers: 5,
    maxEstablishments: 1,
  },
  {
    code: "OPERATIONS",
    name: "Operations",
    description: "Connect plus daily operational workflows.",
    modules: operationsModules,
    maxUsers: 15,
    maxEstablishments: 3,
  },
  {
    code: "BUSINESS",
    name: "Business",
    description: "Operations plus purchasing, inventory, cash and projects.",
    modules: businessModules,
    maxUsers: 50,
    maxEstablishments: 10,
  },
  {
    code: "ENTERPRISE",
    name: "Enterprise",
    description: "All MVP modules with configurable governance.",
    modules: businessModules,
    maxUsers: 500,
    maxEstablishments: 100,
  },
] as const;

const fairScalePriceVersions = [
  { planCode: "CONNECT", billingPeriod: "MONTHLY", baseAmountMinor: 0n, welcomeAmountMinor: 0n, annualDiscountAmountMinor: 0n, includedEstablishments: 1 },
  { planCode: "CONNECT", billingPeriod: "YEARLY", baseAmountMinor: 0n, welcomeAmountMinor: 0n, annualDiscountAmountMinor: 0n, includedEstablishments: 1 },
  { planCode: "OPERATIONS", billingPeriod: "MONTHLY", baseAmountMinor: 1500n, welcomeAmountMinor: 1275n, annualDiscountAmountMinor: 0n, includedEstablishments: 1 },
  { planCode: "OPERATIONS", billingPeriod: "YEARLY", baseAmountMinor: 18000n, welcomeAmountMinor: 14400n, annualDiscountAmountMinor: 3600n, includedEstablishments: 1 },
  { planCode: "BUSINESS", billingPeriod: "MONTHLY", baseAmountMinor: 4500n, welcomeAmountMinor: 3825n, annualDiscountAmountMinor: 0n, includedEstablishments: 3 },
  { planCode: "BUSINESS", billingPeriod: "YEARLY", baseAmountMinor: 54000n, welcomeAmountMinor: 43200n, annualDiscountAmountMinor: 10800n, includedEstablishments: 3 },
  { planCode: "ENTERPRISE", billingPeriod: "MONTHLY", baseAmountMinor: 18000n, welcomeAmountMinor: 15300n, annualDiscountAmountMinor: 0n, includedEstablishments: 10 },
  { planCode: "ENTERPRISE", billingPeriod: "YEARLY", baseAmountMinor: 216000n, welcomeAmountMinor: 172800n, annualDiscountAmountMinor: 43200n, includedEstablishments: 10 },
] as const;

const fairScaleCatalogPublishedAt = new Date("2026-10-19T00:00:00.000Z");
const approvedTariffPublishedAt = new Date("2026-12-06T00:00:00.000Z");
const draftExtensionCatalogAt = new Date("2026-12-06T00:00:00.000Z");
const approvedTariffPriceVersions = [
  { planCode: "CONNECT", billingPeriod: "MONTHLY", baseAmountMinor: 0n, includedEstablishments: 1 },
  { planCode: "CONNECT", billingPeriod: "YEARLY", baseAmountMinor: 0n, includedEstablishments: 1 },
  { planCode: "OPERATIONS", billingPeriod: "MONTHLY", baseAmountMinor: 2500n, includedEstablishments: 1 },
  { planCode: "OPERATIONS", billingPeriod: "YEARLY", baseAmountMinor: 30000n, includedEstablishments: 1 },
  { planCode: "BUSINESS", billingPeriod: "MONTHLY", baseAmountMinor: 5500n, includedEstablishments: 3 },
  { planCode: "BUSINESS", billingPeriod: "YEARLY", baseAmountMinor: 66000n, includedEstablishments: 3 },
  { planCode: "ENTERPRISE", billingPeriod: "MONTHLY", baseAmountMinor: 15000n, includedEstablishments: 5 },
  { planCode: "ENTERPRISE", billingPeriod: "YEARLY", baseAmountMinor: 180000n, includedEstablishments: 5 },
] as const;

const commercialResourceLimits = {
  CONNECT: { members: 2, establishments: 1, catalogReferences: 25, commercialDocumentsMonthly: 0, storageBytes: 50_000_000, documentFileBytes: 2_000_000 },
  OPERATIONS: { members: 3, establishments: 1, catalogReferences: 1_000, commercialDocumentsMonthly: 500, storageBytes: 1_000_000_000, documentFileBytes: 10_000_000 },
  BUSINESS: { members: 8, establishments: 3, catalogReferences: 10_000, commercialDocumentsMonthly: 3_000, storageBytes: 5_000_000_000, documentFileBytes: 20_000_000 },
  ENTERPRISE: { members: 20, establishments: 5, catalogReferences: 50_000, commercialDocumentsMonthly: 15_000, storageBytes: 20_000_000_000, documentFileBytes: 50_000_000 },
} as const;

async function seedReferenceDataOnce(prisma: Prisma.TransactionClient): Promise<void> {
  // Migration proof scripts also seed historical schemas that predate C1.2.
  // Detect the additive table before using its generated Prisma model.
  const productCatalog = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT to_regclass('public.product_catalog') IS NOT NULL AS exists
  `;
  if (productCatalog[0]?.exists) {
    for (const [code, displayName] of [
      ['MONARQUE_CONNECT', 'Monarque Connect'],
      ['ZAMUREK', 'ZAMUREK'],
    ] as const) {
      await prisma.productCatalog.upsert({
        where: { code },
        update: { displayName },
        create: { code, displayName },
        select: { code: true },
      });
    }
  }
  // Some migration-proof scenarios seed an intentionally historical schema
  // before applying the latest additive quota metadata migration. Avoid using
  // the generated Prisma model until its new column exists.
  const quotaPeriodBasisColumn = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'plan_version_quotas' AND column_name = 'period_basis'
    ) AS exists
  `;
  const hasQuotaPeriodBasis = quotaPeriodBasisColumn[0]?.exists === true;
  const seedPlanQuota = async (planVersionId: string, quotaCode: string, limitValue: number): Promise<void> => {
    if (hasQuotaPeriodBasis) {
      await prisma.planVersionQuota.upsert({
        where: { planVersionId_quotaCode: { planVersionId, quotaCode } },
        update: {},
        create: { id: crypto.randomUUID(), planVersionId, quotaCode, unit: 'COUNT', mode: 'CAPACITY', limitValue },
      });
      return;
    }

    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "plan_version_quotas" ("id", "plan_version_id", "quota_code", "unit", "mode", "limit_value")
      VALUES (${crypto.randomUUID()}::uuid, ${planVersionId}::uuid, ${quotaCode}, 'COUNT'::"QuotaUnit", 'CAPACITY'::"QuotaMode", ${BigInt(limitValue)})
      ON CONFLICT ("plan_version_id", "quota_code") DO NOTHING
    `);
  };
  const seedVersionedQuota = async (
    planVersionId: string,
    quotaCode: string,
    input: { unit: 'COUNT' | 'BYTES'; mode: 'CAPACITY' | 'PERIODIC'; periodBasis?: 'BILLING_PERIOD' | 'UTC_CALENDAR_MONTH'; limitValue: number },
  ): Promise<void> => {
    const periodBasis = input.periodBasis ?? 'BILLING_PERIOD';
    if (hasQuotaPeriodBasis) {
      await prisma.planVersionQuota.upsert({
        where: { planVersionId_quotaCode: { planVersionId, quotaCode } },
        update: {},
        create: { id: crypto.randomUUID(), planVersionId, quotaCode, unit: input.unit, mode: input.mode, periodBasis, limitValue: BigInt(input.limitValue) },
      });
      const actual = await prisma.planVersionQuota.findUniqueOrThrow({
        where: { planVersionId_quotaCode: { planVersionId, quotaCode } },
        select: { unit: true, mode: true, periodBasis: true, limitValue: true },
      });
      if (actual.unit !== input.unit || actual.mode !== input.mode || actual.periodBasis !== periodBasis || actual.limitValue !== BigInt(input.limitValue)) {
        throw new Error(`Seeded quota ${quotaCode} conflicts with the approved ${input.mode}/${periodBasis} limit for plan version ${planVersionId}`);
      }
      return;
    }

    // A historical migration-proof schema may not yet have period_basis. Do
    // not seed a calendar-month policy as BILLING_PERIOD via the DB default;
    // the final-schema seed run will add it after the additive migration.
    if (input.periodBasis && input.periodBasis !== 'BILLING_PERIOD') return;

    await prisma.$executeRaw(Prisma.sql`
      INSERT INTO "plan_version_quotas" ("id", "plan_version_id", "quota_code", "unit", "mode", "limit_value")
      VALUES (${crypto.randomUUID()}::uuid, ${planVersionId}::uuid, ${quotaCode}, ${input.unit}::"QuotaUnit", ${input.mode}::"QuotaMode", ${BigInt(input.limitValue)})
      ON CONFLICT ("plan_version_id", "quota_code") DO NOTHING
    `);
    const rows = await prisma.$queryRaw<Array<{ unit: string; mode: string; limit_value: bigint }>>(Prisma.sql`
      SELECT "unit"::text AS unit, "mode"::text AS mode, "limit_value"
      FROM "plan_version_quotas" WHERE "plan_version_id" = ${planVersionId}::uuid AND "quota_code" = ${quotaCode}
    `);
    const actual = rows[0];
    if (!actual || actual.unit !== input.unit || actual.mode !== input.mode || actual.limit_value !== BigInt(input.limitValue)) {
      throw new Error(`Seeded quota ${quotaCode} conflicts with the approved ${input.mode} limit for plan version ${planVersionId}`);
    }
  };
  for (const businessType of businessTypes) {
    await prisma.businessType.upsert({
      where: { code: businessType.code },
      update: {
        name: businessType.name,
        sortOrder: businessType.sortOrder,
        active: true,
      },
      create: businessType,
    });
  }
  for (const [code, displayName, pillar, isCore, dependencies] of modules) {
    await prisma.moduleCatalog.upsert({
      where: { code },
      update: {
        displayName,
        pillar,
        isCore,
        availability: "MVP",
        dependenciesJson: dependencies,
      },
      create: {
        code,
        displayName,
        pillar,
        isCore,
        availability: "MVP",
        dependenciesJson: dependencies,
      },
    });
  }
  // Product/module applicability is server-controlled. ZAMUREK receives only
  // the explicitly shared Core modules until its product capabilities are approved.
  const productModules = await prisma.$queryRaw<Array<{ exists: boolean }>>`
    SELECT to_regclass('public.product_modules') IS NOT NULL AS exists
  `;
  if (productModules[0]?.exists) {
    const catalog = await prisma.moduleCatalog.findMany({ select: { code: true, isCore: true } });
    for (const module of catalog) {
      await prisma.productModule.upsert({
        where: { productCode_moduleCode: { productCode: 'MONARQUE_CONNECT', moduleCode: module.code } },
        update: {},
        create: { productCode: 'MONARQUE_CONNECT', moduleCode: module.code },
      });
      if (module.isCore) {
        await prisma.productModule.upsert({
          where: { productCode_moduleCode: { productCode: 'ZAMUREK', moduleCode: module.code } },
          update: {},
          create: { productCode: 'ZAMUREK', moduleCode: module.code },
        });
      }
    }
  }

  for (const [businessTypeCode, moduleCodes] of Object.entries(businessTypePresets)) {
    for (const moduleCode of moduleCodes) {
      await prisma.moduleBusinessTypePreset.upsert({
        where: { businessTypeCode_moduleCode: { businessTypeCode, moduleCode } },
        update: { recommended: true, defaultEnabled: true },
        create: { businessTypeCode, moduleCode, recommended: true, defaultEnabled: true },
      });
    }
  }
  for (const plan of plans) {
    await prisma.plan.upsert({
      where: { code: plan.code },
      update: { name: plan.name, description: plan.description },
      create: {
        code: plan.code,
        name: plan.name,
        description: plan.description,
      },
      select: { code: true },
    });
    const planVersion = await prisma.planVersion.upsert({
      where: { planCode_version: { planCode: plan.code, version: 1 } },
      update: {},
      create: {
        id: crypto.randomUUID(),
        planCode: plan.code,
        version: 1,
        status: "ACTIVE",
        currency: "EUR",
        billingPeriod: "MONTHLY",
        publishedAt: new Date("2026-10-11T00:00:00.000Z"),
      },
      select: { id: true },
    });
    for (const moduleCode of plan.modules) {
      await prisma.planVersionModule.upsert({
        where: {
          planVersionId_moduleCode: {
            planVersionId: planVersion.id,
            moduleCode,
          },
        },
        update: {},
        create: {
          planVersionId: planVersion.id,
          productCode: 'MONARQUE_CONNECT',
          moduleCode,
          defaultEnabled: true,
        },
      });
    }
    for (const [quotaCode, limitValue] of [
      ["MAX_USERS", plan.maxUsers],
      ["MAX_ESTABLISHMENTS", plan.maxEstablishments],
    ] as const) {
      await seedPlanQuota(planVersion.id, quotaCode, limitValue);
    }

    for (const billingPeriod of ["MONTHLY", "YEARLY"] as const) {
      const fairScalePlanVersion = await prisma.planVersion.upsert({
        where: { planCode_version: { planCode: plan.code, version: billingPeriod === "MONTHLY" ? 2 : 3 } },
        update: {},
        create: {
          id: crypto.randomUUID(),
          planCode: plan.code,
          version: billingPeriod === "MONTHLY" ? 2 : 3,
          status: "ACTIVE",
          currency: "USD",
          billingPeriod,
          publishedAt: fairScaleCatalogPublishedAt,
        },
        select: { id: true },
      });
      for (const moduleCode of plan.modules) {
        await prisma.planVersionModule.upsert({
          where: { planVersionId_moduleCode: { planVersionId: fairScalePlanVersion.id, moduleCode } },
          update: {},
          create: { planVersionId: fairScalePlanVersion.id, productCode: 'MONARQUE_CONNECT', moduleCode, defaultEnabled: true },
        });
      }
      for (const [quotaCode, limitValue] of [
        ["MAX_USERS", plan.maxUsers],
        ["MAX_ESTABLISHMENTS", plan.maxEstablishments],
      ] as const) {
        await seedPlanQuota(fairScalePlanVersion.id, quotaCode, limitValue);
      }
    }

    for (const { billingPeriod, version, includesStorage } of [
      { billingPeriod: 'MONTHLY', version: 4, includesStorage: false },
      { billingPeriod: 'YEARLY', version: 5, includesStorage: false },
      { billingPeriod: 'MONTHLY', version: 6, includesStorage: true },
      { billingPeriod: 'YEARLY', version: 7, includesStorage: true },
      { billingPeriod: 'MONTHLY', version: 8, includesStorage: true },
      { billingPeriod: 'YEARLY', version: 9, includesStorage: true },
    ] as const) {
      const resourcePlan = commercialResourceLimits[plan.code];
      const resourcePlanVersion = await prisma.planVersion.upsert({
        where: { planCode_version: { planCode: plan.code, version } },
        update: {},
        create: {
          id: crypto.randomUUID(), productCode: 'MONARQUE_CONNECT', planCode: plan.code,
          version, status: 'DRAFT', currency: 'USD', billingPeriod,
        },
        select: { id: true, productCode: true, status: true, currency: true, billingPeriod: true, publishedAt: true },
      });
      if (
        resourcePlanVersion.productCode !== 'MONARQUE_CONNECT' || resourcePlanVersion.status !== 'DRAFT' ||
        resourcePlanVersion.currency.trim() !== 'USD' || resourcePlanVersion.billingPeriod !== billingPeriod ||
        resourcePlanVersion.publishedAt !== null
      ) {
        throw new Error(`Seeded commercial resource plan ${plan.code}/${billingPeriod} conflicts with its unpublished draft`);
      }
      for (const moduleCode of plan.modules) {
        await prisma.planVersionModule.upsert({
          where: { planVersionId_moduleCode: { planVersionId: resourcePlanVersion.id, moduleCode } },
          update: {},
          create: { planVersionId: resourcePlanVersion.id, productCode: 'MONARQUE_CONNECT', moduleCode, defaultEnabled: true },
        });
      }
      // These are Connect's approved future-plan capacities only. They remain
      // DRAFT and do not establish allocation across products; issue #259 must
      // resolve shared Membership/Establishment capacity before activation.
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_USERS', {
        unit: 'COUNT', mode: 'CAPACITY', limitValue: resourcePlan.members,
      });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_ESTABLISHMENTS', {
        unit: 'COUNT', mode: 'CAPACITY', limitValue: resourcePlan.establishments,
      });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_CATALOG_REFERENCES', {
        unit: 'COUNT', mode: 'CAPACITY', limitValue: resourcePlan.catalogReferences,
      });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', {
        unit: 'COUNT', mode: 'PERIODIC', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: resourcePlan.commercialDocumentsMonthly,
      });
      if (includesStorage) {
        await seedVersionedQuota(resourcePlanVersion.id, 'MAX_STORAGE_BYTES', {
          unit: 'BYTES', mode: 'CAPACITY', limitValue: resourcePlan.storageBytes,
        });
        await seedVersionedQuota(resourcePlanVersion.id, 'MAX_DOCUMENT_FILE_BYTES', {
          unit: 'BYTES', mode: 'CAPACITY', limitValue: resourcePlan.documentFileBytes,
        });
      }
    }

    for (const { billingPeriod, version } of [
      { billingPeriod: 'MONTHLY', version: 8 },
      { billingPeriod: 'YEARLY', version: 9 },
    ] as const) {
      const resourcePlan = commercialResourceLimits[plan.code];
      const resourcePlanVersion = await prisma.planVersion.upsert({
        where: { planCode_version: { planCode: plan.code, version } },
        update: {},
        create: { id: crypto.randomUUID(), productCode: 'MONARQUE_CONNECT', planCode: plan.code, version, status: 'DRAFT', currency: 'USD', billingPeriod },
        select: { id: true, productCode: true, status: true, currency: true, billingPeriod: true, publishedAt: true },
      });
      if (resourcePlanVersion.productCode !== 'MONARQUE_CONNECT' || resourcePlanVersion.status !== 'DRAFT' || resourcePlanVersion.currency.trim() !== 'USD' || resourcePlanVersion.billingPeriod !== billingPeriod || resourcePlanVersion.publishedAt !== null) {
        throw new Error(`Seeded complete commercial resource plan ${plan.code}/${billingPeriod} conflicts with its unpublished draft`);
      }
      for (const moduleCode of plan.modules) {
        await prisma.planVersionModule.upsert({
          where: { planVersionId_moduleCode: { planVersionId: resourcePlanVersion.id, moduleCode } },
          update: {},
          create: { planVersionId: resourcePlanVersion.id, productCode: 'MONARQUE_CONNECT', moduleCode, defaultEnabled: true },
        });
      }
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_USERS', { unit: 'COUNT', mode: 'CAPACITY', limitValue: resourcePlan.members });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_ESTABLISHMENTS', { unit: 'COUNT', mode: 'CAPACITY', limitValue: resourcePlan.establishments });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_CATALOG_REFERENCES', { unit: 'COUNT', mode: 'CAPACITY', limitValue: resourcePlan.catalogReferences });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', { unit: 'COUNT', mode: 'PERIODIC', periodBasis: 'UTC_CALENDAR_MONTH', limitValue: resourcePlan.commercialDocumentsMonthly });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_STORAGE_BYTES', { unit: 'BYTES', mode: 'CAPACITY', limitValue: resourcePlan.storageBytes });
      await seedVersionedQuota(resourcePlanVersion.id, 'MAX_DOCUMENT_FILE_BYTES', { unit: 'BYTES', mode: 'CAPACITY', limitValue: resourcePlan.documentFileBytes });
    }

    for (const price of fairScalePriceVersions.filter(({ planCode }) => planCode === plan.code)) {
      const priceVersion = await prisma.priceVersion.upsert({
        where: {
          planCode_version_billingPeriod: {
            planCode: price.planCode,
            version: 1,
            billingPeriod: price.billingPeriod,
          },
        },
        update: {},
        create: {
          id: crypto.randomUUID(),
          planCode: price.planCode,
          version: 1,
          billingPeriod: price.billingPeriod,
          currency: "USD",
          status: "ACTIVE",
          baseAmountMinor: price.baseAmountMinor,
          welcomeAmountMinor: price.welcomeAmountMinor,
          annualDiscountAmountMinor: price.annualDiscountAmountMinor,
          includedEstablishments: price.includedEstablishments,
          startsAt: fairScaleCatalogPublishedAt,
          publishedAt: fairScaleCatalogPublishedAt,
        },
        select: { id: true },
      });

      if (price.planCode !== "CONNECT") {
        const addonAmountMinor = price.billingPeriod === "MONTHLY" ? 1000n : 12000n;
        await prisma.priceComponent.upsert({
          where: {
            priceVersionId_code: {
              priceVersionId: priceVersion.id,
              code: "ESTABLISHMENT",
            },
          },
          update: {},
          create: {
            id: crypto.randomUUID(),
            priceVersionId: priceVersion.id,
            code: "ESTABLISHMENT",
            kind: "ESTABLISHMENT_ADDON",
            currency: "USD",
            amountMinor: addonAmountMinor,
            capacityUnits: 1,
          },
        });
      }
    }

    for (const price of approvedTariffPriceVersions.filter(({ planCode }) => planCode === plan.code)) {
      const priceVersion = await prisma.priceVersion.upsert({
        where: { planCode_version_billingPeriod: { planCode: price.planCode, version: 2, billingPeriod: price.billingPeriod } },
        update: {},
        create: {
          id: crypto.randomUUID(), planCode: price.planCode, version: 2, billingPeriod: price.billingPeriod,
          currency: "USD", status: "ACTIVE", baseAmountMinor: price.baseAmountMinor,
          welcomeAmountMinor: price.baseAmountMinor, annualDiscountAmountMinor: 0n,
          includedEstablishments: price.includedEstablishments,
          startsAt: approvedTariffPublishedAt, publishedAt: approvedTariffPublishedAt,
        },
        select: { id: true, currency: true, baseAmountMinor: true, welcomeAmountMinor: true, annualDiscountAmountMinor: true, includedEstablishments: true, startsAt: true, publishedAt: true },
      });
      if (
        priceVersion.currency.trim() !== "USD" ||
        priceVersion.baseAmountMinor !== price.baseAmountMinor ||
        priceVersion.welcomeAmountMinor !== price.baseAmountMinor ||
        priceVersion.annualDiscountAmountMinor !== 0n ||
        priceVersion.includedEstablishments !== price.includedEstablishments ||
        priceVersion.startsAt.toISOString() !== approvedTariffPublishedAt.toISOString() ||
        priceVersion.publishedAt?.toISOString() !== approvedTariffPublishedAt.toISOString()
      ) {
        throw new Error(`Seeded FairScale tariff v2 conflicts with the approved ${price.planCode}/${price.billingPeriod} tariff`);
      }
      if (price.planCode !== "CONNECT") {
        const addonAmountMinor = price.billingPeriod === "MONTHLY" ? 800n : 9600n;
        const component = await prisma.priceComponent.upsert({
          where: { priceVersionId_code: { priceVersionId: priceVersion.id, code: "ESTABLISHMENT" } },
          update: {},
          create: { id: crypto.randomUUID(), priceVersionId: priceVersion.id, code: "ESTABLISHMENT", kind: "ESTABLISHMENT_ADDON", currency: "USD", amountMinor: addonAmountMinor, capacityUnits: 1 },
          select: { kind: true, currency: true, amountMinor: true, capacityUnits: true },
        });
        if (component.kind !== "ESTABLISHMENT_ADDON" || component.currency.trim() !== "USD" || component.amountMinor !== addonAmountMinor || component.capacityUnits !== 1) {
          throw new Error(`Seeded FairScale tariff v2 has a conflicting establishment add-on for ${price.planCode}/${price.billingPeriod}`);
        }
      }
    }

    for (const price of approvedTariffPriceVersions.filter(({ planCode }) => planCode === plan.code)) {
      const priceVersion = await prisma.priceVersion.upsert({
        where: { planCode_version_billingPeriod: { planCode: price.planCode, version: 3, billingPeriod: price.billingPeriod } },
        update: {},
        create: {
          id: crypto.randomUUID(), planCode: price.planCode, version: 3, billingPeriod: price.billingPeriod,
          currency: 'USD', status: 'DRAFT', baseAmountMinor: price.baseAmountMinor,
          welcomeAmountMinor: price.baseAmountMinor, annualDiscountAmountMinor: 0n,
          includedEstablishments: price.includedEstablishments,
          startsAt: draftExtensionCatalogAt,
        },
        select: { id: true, currency: true, status: true, baseAmountMinor: true, welcomeAmountMinor: true, annualDiscountAmountMinor: true, includedEstablishments: true, startsAt: true, publishedAt: true },
      });
      if (priceVersion.currency.trim() !== 'USD' || priceVersion.status !== 'DRAFT' || priceVersion.baseAmountMinor !== price.baseAmountMinor || priceVersion.welcomeAmountMinor !== price.baseAmountMinor || priceVersion.annualDiscountAmountMinor !== 0n || priceVersion.includedEstablishments !== price.includedEstablishments || priceVersion.startsAt.toISOString() !== draftExtensionCatalogAt.toISOString() || priceVersion.publishedAt !== null) {
        throw new Error(`Seeded extension catalog v3 conflicts with its unpublished ${price.planCode}/${price.billingPeriod} draft`);
      }

      if (price.planCode === 'CONNECT') continue;
      const annualFactor = price.billingPeriod === 'YEARLY' ? 12n : 1n;
      const extensionComponents = [
        { code: 'MEMBER', quotaCode: 'MAX_USERS', monthlyAmountMinor: 300n, quotaAmount: 1n },
        { code: 'ESTABLISHMENT', quotaCode: 'MAX_ESTABLISHMENTS', monthlyAmountMinor: 800n, quotaAmount: 1n },
        { code: 'STORAGE_5GB', quotaCode: 'MAX_STORAGE_BYTES', monthlyAmountMinor: 500n, quotaAmount: 5_000_000_000n },
        { code: 'COMMERCIAL_DOCUMENTS_1000', quotaCode: 'MAX_COMMERCIAL_DOCUMENTS_MONTHLY', monthlyAmountMinor: 300n, quotaAmount: 1_000n },
        { code: 'CATALOG_REFERENCES_10000', quotaCode: 'MAX_CATALOG_REFERENCES', monthlyAmountMinor: 500n, quotaAmount: 10_000n },
      ] as const;
      for (const extension of extensionComponents) {
        const amountMinor = extension.monthlyAmountMinor * annualFactor;
        const component = await prisma.priceComponent.upsert({
          where: { priceVersionId_code: { priceVersionId: priceVersion.id, code: extension.code } },
          update: {},
          create: { id: crypto.randomUUID(), priceVersionId: priceVersion.id, code: extension.code, kind: 'QUOTA_ADDON', quotaCode: extension.quotaCode, quotaAmount: extension.quotaAmount, currency: 'USD', amountMinor, capacityUnits: 1 },
          select: { kind: true, quotaCode: true, quotaAmount: true, currency: true, amountMinor: true },
        });
        if (component.kind !== 'QUOTA_ADDON' || component.quotaCode !== extension.quotaCode || component.quotaAmount !== extension.quotaAmount || component.currency.trim() !== 'USD' || component.amountMinor !== amountMinor) {
          throw new Error(`Seeded extension ${extension.code} conflicts with the approved ${price.planCode}/${price.billingPeriod} draft`);
        }
      }
    }
  }
}

export async function seedReferenceData(prisma: PrismaClient): Promise<void> {
  // The transaction starts before it can acquire the cross-process advisory lock.
  // Concurrent seed invocations therefore need a budget for both lock contention
  // and the full idempotent reference-data pass.
  await prisma.$transaction(
    async (transaction) => {
      await transaction.$queryRaw<Array<{ lock: string }>>`SELECT pg_advisory_xact_lock(749218, 1)::text AS lock`;
      await seedReferenceDataOnce(transaction);
    },
    { maxWait: 30_000, timeout: 30_000 },
  );
}

export async function main(): Promise<void> {
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    await seedReferenceData(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]))
  await main();
