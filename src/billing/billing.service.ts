import { randomUUID, createHash, createHmac } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type BillingPeriod } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { calculateFairScaleQuote, type FairScaleBillingPeriod, type FairScalePlanCode, type FairScalePromotion } from './fairscale-pricing.js';
import type { CreateBillingCheckoutOrderDto, CreateBillingPaymentAttemptDto, CreateBillingQuoteDto, EstimateBillingCapacityDto } from './billing.dto.js';
import { assertCommercialBillingEnabled } from './billing-mode.js';
import { PawaPaySandboxProvider } from './pawapay-sandbox.provider.js';

const planCodes = new Set<FairScalePlanCode>(['CONNECT', 'OPERATIONS', 'BUSINESS', 'ENTERPRISE']);
const LEGACY_PRODUCT_CODE = 'MONARQUE_CONNECT' as const;
// Price version 1 is retained for historical agreements and renewal snapshots.
// New catalog reads and quotes must never fall back to its historical promotions.
const minimumConnectCommercialPriceVersion = 2;
const billingPeriods = new Set<FairScaleBillingPeriod>(['MONTHLY', 'YEARLY']);
const welcomePromotion = 'WELCOME_MONTHLY15';
const annualPromotion = 'ANNUAL20';
const quoteLifetimeMs = 15 * 60 * 1000;

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly outbox: PrismaOutboxWriter,
    private readonly pawapay: PawaPaySandboxProvider,
  ) {}

  async catalog(): Promise<unknown> {
    const now = new Date();
    const publishedPrices = await this.prisma.priceVersion.findMany({ where: { productCode: LEGACY_PRODUCT_CODE, version: { gte: minimumConnectCommercialPriceVersion }, currency: 'USD', status: 'ACTIVE', publishedAt: { not: null }, startsAt: { lte: now }, OR: [{ retiredAt: null }, { retiredAt: { gt: now } }] }, orderBy: [{ planCode: 'asc' }, { billingPeriod: 'asc' }, { version: 'desc' }, { startsAt: 'desc' }], include: { components: true } });
    const latestByPlanPeriod = new Map<string, (typeof publishedPrices)[number]>();
    for (const price of publishedPrices) {
      const key = `${price.planCode}:${price.billingPeriod}`;
      if (!latestByPlanPeriod.has(key)) latestByPlanPeriod.set(key, price);
    }
    const prices = [...latestByPlanPeriod.values()];
    if (!prices.length) throw new NotFoundException('FairScale catalog is not published');
    const expectedPlanPeriods = [...planCodes].flatMap((planCode) => [...billingPeriods].map((billingPeriod) => `${planCode}:${billingPeriod}`));
    if (prices.length !== expectedPlanPeriods.length || expectedPlanPeriods.some((key) => !latestByPlanPeriod.has(key))) {
      throw new NotFoundException('FairScale catalog is incomplete');
    }
    if (prices.some((price) => price.welcomeAmountMinor !== price.baseAmountMinor || price.annualDiscountAmountMinor !== 0n)) {
      throw new ConflictException('Published Connect prices violate the no-discount policy');
    }
    const catalogVersion = Math.max(...prices.map((price) => price.version));
    const addonPrices = new Map<string, { code: string; catalogVersion: number; billingPeriod: BillingPeriod; currency: string; amountMinor: number; capacityUnits: number }>();
    for (const price of prices) {
      for (const component of price.components.filter((candidate) => candidate.code === 'ESTABLISHMENT')) {
        const addon = { code: component.code, catalogVersion: price.version, billingPeriod: price.billingPeriod, currency: component.currency.trim(), amountMinor: Number(component.amountMinor), capacityUnits: component.capacityUnits };
        const key = `${addon.code}:${addon.catalogVersion}:${addon.billingPeriod}`;
        const existing = addonPrices.get(key);
        if (existing && (existing.currency !== addon.currency || existing.amountMinor !== addon.amountMinor || existing.capacityUnits !== addon.capacityUnits)) {
          throw new ConflictException('Published Connect add-on prices are inconsistent');
        }
        if (!existing) addonPrices.set(key, addon);
      }
    }
    return {
      catalogVersion,
      currency: 'USD',
      plans: prices.map((price) => ({ planCode: price.planCode, catalogVersion: price.version, billingPeriod: price.billingPeriod, currency: price.currency.trim(), baseAmountMinor: Number(price.baseAmountMinor), welcomeAmountMinor: Number(price.welcomeAmountMinor), annualDiscountAmountMinor: Number(price.annualDiscountAmountMinor), includedEstablishments: price.includedEstablishments })),
      addons: [...addonPrices.values()],
      publishedAt: prices.reduce((latest, price) => price.publishedAt && price.publishedAt > latest ? price.publishedAt : latest, prices[0]!.publishedAt!).toISOString(),
    };
  }

  async createQuote(principal: AuthPrincipal, organizationId: string, input: CreateBillingQuoteDto, rawIdempotencyKey?: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:write');
    this.validateQuoteInput(input, rawIdempotencyKey);
    const idempotencyKey = rawIdempotencyKey!.trim();
    const asOf = new Date();
    const payloadHash = this.hash({ planCode: input.planCode, billingPeriod: input.billingPeriod, activeEstablishmentCount: input.activeEstablishmentCount, asOf: asOf.toISOString() });
    const eventContext = currentEventContext() ?? createRequestContext();

    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.billingQuote.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } }, include: { lines: true } });
      if (existing) {
        if (existing.planCode !== input.planCode || existing.billingPeriod !== input.billingPeriod || existing.activeEstablishmentCount !== input.activeEstablishmentCount) throw new ConflictException('Idempotency-Key was already used with a different quote');
        return this.serializeQuote(existing);
      }
      const price = await tx.priceVersion.findFirst({ where: { productCode: LEGACY_PRODUCT_CODE, planCode: input.planCode, billingPeriod: input.billingPeriod, version: { gte: minimumConnectCommercialPriceVersion }, currency: 'USD', status: 'ACTIVE', startsAt: { lte: asOf }, OR: [{ retiredAt: null }, { retiredAt: { gt: asOf } }] }, orderBy: [{ version: 'desc' }, { startsAt: 'desc' }], include: { components: true } });
      if (!price) throw new ConflictException('Requested FairScale price is not available');
      if (price.welcomeAmountMinor !== price.baseAmountMinor || price.annualDiscountAmountMinor !== 0n) {
        throw new ConflictException('Discounts are not available under the current Connect commercial policy');
      }
      const addon = price.components.find((component) => component.code === 'ESTABLISHMENT');
      if (input.activeEstablishmentCount > price.includedEstablishments && !addon) throw new ConflictException('Requested establishment capacity is not available for this plan');
      const customer = await this.ensureBillingCustomer(tx, organizationId, price.welcomeAmountMinor < price.baseAmountMinor);
      const promotionReservation = await this.reservePromotion(tx, customer.id, input.billingPeriod, price);
      const promotion = promotionReservation.code;
      const amounts = calculateFairScaleQuote({ planCode: input.planCode, billingPeriod: input.billingPeriod, activeEstablishments: input.activeEstablishmentCount, price: { baseAmountMinor: price.baseAmountMinor, welcomeAmountMinor: price.welcomeAmountMinor, annualDiscountAmountMinor: price.annualDiscountAmountMinor, includedEstablishments: price.includedEstablishments, addonAmountMinor: addon?.amountMinor ?? 0n }, promotion });
      const quoteId = randomUUID();
      const quote = await tx.billingQuote.create({ data: { id: quoteId, organizationId, billingCustomerId: customer.id, priceVersionId: price.id, idempotencyKey, status: 'ISSUED', planCode: input.planCode, billingPeriod: input.billingPeriod, currency: 'USD', catalogVersion: price.version, baseAmountMinor: amounts.baseAmountMinor, discountAmountMinor: amounts.discountAmountMinor, addonAmountMinor: amounts.addonAmountMinor, totalAmountMinor: amounts.totalAmountMinor, activeEstablishmentCount: input.activeEstablishmentCount, includedEstablishments: amounts.includedEstablishments, addonEstablishments: amounts.addonEstablishments, promotionCode: promotion === 'NONE' ? null : promotion, promotionStatus: promotion === 'NONE' ? 'NONE' : promotion === 'ANNUAL20' ? 'ELIGIBLE' : 'RESERVED', expiresAt: new Date(Date.now() + quoteLifetimeMs), lines: { create: this.lines(price, amounts, input.billingPeriod) } }, include: { lines: true } });
      if (promotionReservation.redemptionId) await tx.billingPromotionRedemption.update({ where: { id: promotionReservation.redemptionId }, data: { quoteId, amountMinor: amounts.discountAmountMinor } });
      await tx.auditEvent.create({ data: { id: randomUUID(), action: 'QUOTE_CREATED', actorUserId: principal.userId, organizationId, targetType: 'BillingQuote', targetId: quote.id, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { planCode: input.planCode, billingPeriod: input.billingPeriod, totalAmountMinor: amounts.totalAmountMinor.toString(), catalogVersion: price.version, payloadHash } } });
      await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'billing.quote.created', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'BillingQuote', id: quote.id }, organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'fairscale-billing-quote', payload: { planCode: input.planCode, billingPeriod: input.billingPeriod, catalogVersion: price.version, totalAmountMinor: amounts.totalAmountMinor.toString() } }));
      return this.serializeQuote(quote);
    });
  }

  async getQuote(principal: AuthPrincipal, organizationId: string, quoteId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:read');
    const quote = await this.prisma.billingQuote.findFirst({ where: { id: quoteId, organizationId }, include: { lines: true } });
    if (!quote) throw new NotFoundException('Billing quote not found');
    return this.serializeQuote(quote);
  }

  async createCheckoutOrder(principal: AuthPrincipal, organizationId: string, input: CreateBillingCheckoutOrderDto, rawIdempotencyKey?: string): Promise<unknown> {
    assertCommercialBillingEnabled();
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:write');
    const idempotencyKey = this.requireIdempotencyKey(rawIdempotencyKey);
    if (!input.quoteId) throw new BadRequestException('quoteId is required');
    const eventContext = currentEventContext() ?? createRequestContext();
    const now = new Date();

    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw(Prisma.sql`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`);
      const existing = await tx.billingCheckoutOrder.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } });
      if (existing) {
        if (existing.quoteId !== input.quoteId) throw new ConflictException('Idempotency-Key was already used with a different checkout order');
        return this.serializeCheckoutOrder(existing);
      }
      const quote = await tx.billingQuote.findFirst({ where: { id: input.quoteId, organizationId }, include: { lines: true } });
      if (!quote) throw new NotFoundException('Billing quote not found');
      if (!['ISSUED', 'ACCEPTED'].includes(quote.status) || quote.expiresAt <= now) throw new ConflictException('Billing quote is expired or no longer payable');
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : new Date(Math.min(quote.expiresAt.getTime(), now.getTime() + quoteLifetimeMs));
      if (Number.isNaN(expiresAt.getTime()) || expiresAt <= now || expiresAt > quote.expiresAt) throw new BadRequestException('expiresAt must be valid and no later than the quote expiry');
      const order = await tx.billingCheckoutOrder.create({ data: { id: randomUUID(), organizationId, billingCustomerId: quote.billingCustomerId, quoteId: quote.id, idempotencyKey, status: 'CREATED', currency: quote.currency, amountMinor: quote.totalAmountMinor, expiresAt } });
      await tx.billingQuote.update({ where: { id: quote.id }, data: { status: 'ACCEPTED' } });
      await tx.auditEvent.create({ data: { id: randomUUID(), action: 'BILLING_CHECKOUT_CREATED', actorUserId: principal.userId, organizationId, targetType: 'BillingCheckoutOrder', targetId: order.id, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { quoteId: quote.id, amountMinor: quote.totalAmountMinor.toString(), currency: quote.currency.trim() } } });
      await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'billing.checkout.created', eventVersion: 1, occurredAt: now.toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'BillingCheckoutOrder', id: order.id }, organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'fairscale-billing-checkout', payload: { quoteId: quote.id, amountMinor: quote.totalAmountMinor.toString(), currency: quote.currency.trim() } }));
      return this.serializeCheckoutOrder(order);
    });
  }

  async getCheckoutOrder(principal: AuthPrincipal, organizationId: string, checkoutOrderId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:read');
    const order = await this.prisma.billingCheckoutOrder.findFirst({ where: { id: checkoutOrderId, organizationId } });
    if (!order) throw new NotFoundException('Billing checkout order not found');
    return this.serializeCheckoutOrder(order);
  }

  async getCheckoutPaymentAttempt(principal: AuthPrincipal, organizationId: string, checkoutOrderId: string, attemptId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:read');
    const attempt = await this.prisma.billingPaymentAttempt.findFirst({ where: { id: attemptId, organizationId, checkoutOrderId } });
    if (!attempt) throw new NotFoundException('Billing payment attempt not found');
    return this.serializePaymentAttempt(attempt);
  }

  async getInvoicePaymentAttempt(principal: AuthPrincipal, organizationId: string, invoiceId: string, attemptId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:read');
    const attempt = await this.prisma.billingPaymentAttempt.findFirst({ where: { id: attemptId, organizationId, invoiceId } });
    if (!attempt) throw new NotFoundException('Billing payment attempt not found');
    return this.serializePaymentAttempt(attempt);
  }

  async createPaymentAttempt(principal: AuthPrincipal, organizationId: string, checkoutOrderId: string, input: CreateBillingPaymentAttemptDto, rawIdempotencyKey?: string): Promise<unknown> {
    assertCommercialBillingEnabled();
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:write');
    const idempotencyKey = this.requireIdempotencyKey(rawIdempotencyKey);
    if (!input.provider) throw new BadRequestException('provider is required');
    if (input.provider === 'PAWAPAY_SANDBOX' && (!input.phoneNumber || !input.networkProvider)) throw new BadRequestException('PawaPay requires a DRC phone number and mobile-money provider');
    const requestFingerprint = this.paymentAttemptFingerprint(input);
    const eventContext = currentEventContext() ?? createRequestContext();
    const attempt = await this.prisma.$transaction(async (tx) => {
      const order = await tx.billingCheckoutOrder.findFirst({ where: { id: checkoutOrderId, organizationId } });
      if (!order) throw new NotFoundException('Billing checkout order not found');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM billing_checkout_orders WHERE id = ${checkoutOrderId}::uuid FOR UPDATE`);
      const lockedOrder = await tx.billingCheckoutOrder.findUniqueOrThrow({ where: { id: order.id } });
      const existing = await tx.billingPaymentAttempt.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } });
      if (existing) {
        if (existing.checkoutOrderId !== checkoutOrderId || existing.provider !== input.provider) throw new ConflictException('Idempotency-Key was already used with a different payment attempt');
        if (existing.requestFingerprint && existing.requestFingerprint !== requestFingerprint) throw new ConflictException('Idempotency-Key was already used with different payer details');
        return existing;
      }
      const activeAttempt = await tx.billingPaymentAttempt.findFirst({ where: { checkoutOrderId, status: { in: ['CREATED', 'REQUIRES_ACTION', 'PROCESSING'] } }, select: { id: true } });
      if (activeAttempt) throw new ConflictException('A payment attempt is already in progress for this checkout order');
      if (!['CREATED', 'PAYMENT_PENDING'].includes(lockedOrder.status) || lockedOrder.expiresAt <= new Date()) throw new ConflictException('Checkout order is not payable');
      if (input.provider !== 'TEST' && input.provider !== 'PAWAPAY_SANDBOX') throw new ConflictException('No verified billing payment provider is enabled');
      if (input.provider === 'TEST' && process.env.NODE_ENV !== 'test') throw new ConflictException('Test billing provider is only available in tests');
      if (input.provider === 'PAWAPAY_SANDBOX' && !this.pawapay.isConfigured()) throw new ConflictException('PawaPay sandbox is not configured');
      const attemptId = randomUUID();
      const createdAttempt = await tx.billingPaymentAttempt.create({ data: { id: attemptId, billingCustomerId: lockedOrder.billingCustomerId, organizationId, checkoutOrderId: lockedOrder.id, idempotencyKey, requestFingerprint, provider: input.provider, providerPaymentId: input.provider === 'TEST' ? `test_${attemptId}` : attemptId, status: 'REQUIRES_ACTION', amountMinor: lockedOrder.amountMinor, currency: lockedOrder.currency } });
      await tx.billingCheckoutOrder.update({ where: { id: lockedOrder.id }, data: { status: 'PAYMENT_PENDING' } });
      await tx.auditEvent.create({ data: { id: randomUUID(), action: 'BILLING_PAYMENT_ATTEMPT_CREATED', actorUserId: principal.userId, organizationId, targetType: 'BillingPaymentAttempt', targetId: createdAttempt.id, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { checkoutOrderId: lockedOrder.id, provider: input.provider, amountMinor: lockedOrder.amountMinor.toString(), currency: lockedOrder.currency.trim() } } });
      await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'billing.payment_attempt.created', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'BillingPaymentAttempt', id: createdAttempt.id }, organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'fairscale-billing-payment', payload: { checkoutOrderId: lockedOrder.id, provider: input.provider, amountMinor: lockedOrder.amountMinor.toString(), currency: lockedOrder.currency.trim() } }));
      return createdAttempt;
    });
    if (input.provider === 'PAWAPAY_SANDBOX' && ['REQUIRES_ACTION', 'PROCESSING'].includes(attempt.status)) {
      const intent = await this.pawapay.createPaymentIntent({ paymentAttemptId: attempt.providerPaymentId ?? attempt.id, amountMinor: attempt.amountMinor, currency: attempt.currency.trim(), details: { phoneNumber: input.phoneNumber!, networkProvider: input.networkProvider! } });
      await this.prisma.billingPaymentAttempt.updateMany({
        where: { id: attempt.id, status: { in: ['REQUIRES_ACTION', 'PROCESSING'] } },
        data: intent.status === 'FAILED' ? { status: 'FAILED', failureCode: 'PROVIDER_REJECTED' } : { status: 'PROCESSING' },
      });
      const updated = await this.prisma.billingPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
      return this.serializePaymentAttempt(updated);
    }
    return this.serializePaymentAttempt(attempt);
  }

  async createInvoicePaymentAttempt(principal: AuthPrincipal, organizationId: string, invoiceId: string, input: CreateBillingPaymentAttemptDto, rawIdempotencyKey?: string): Promise<unknown> {
    assertCommercialBillingEnabled();
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:write');
    const idempotencyKey = this.requireIdempotencyKey(rawIdempotencyKey);
    if (input.provider === 'PAWAPAY_SANDBOX' && (!input.phoneNumber || !input.networkProvider)) throw new BadRequestException('PawaPay requires a DRC phone number and mobile-money provider');
    if (input.provider !== 'PAWAPAY_SANDBOX') throw new ConflictException('Invoice payment currently requires PAWAPAY_SANDBOX');
    if (!this.pawapay.isConfigured()) throw new ConflictException('PawaPay sandbox is not configured');
    const requestFingerprint = this.paymentAttemptFingerprint(input);
    const eventContext = currentEventContext() ?? createRequestContext();
    const attempt = await this.prisma.$transaction(async (tx) => {
      const invoice = await tx.billingInvoice.findFirst({ where: { id: invoiceId, organizationId } });
      if (!invoice) throw new NotFoundException('Billing invoice not found');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM billing_invoices WHERE id = ${invoiceId}::uuid FOR UPDATE`);
      const lockedInvoice = await tx.billingInvoice.findUniqueOrThrow({ where: { id: invoiceId } });
      const existing = await tx.billingPaymentAttempt.findUnique({ where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } } });
      if (existing) {
        if (existing.invoiceId !== invoiceId || existing.provider !== input.provider) throw new ConflictException('Idempotency-Key was already used with a different payment attempt');
        if (existing.requestFingerprint && existing.requestFingerprint !== requestFingerprint) throw new ConflictException('Idempotency-Key was already used with different payer details');
        return existing;
      }
      const activeAttempt = await tx.billingPaymentAttempt.findFirst({ where: { invoiceId, status: { in: ['CREATED', 'REQUIRES_ACTION', 'PROCESSING'] } }, select: { id: true } });
      if (activeAttempt) throw new ConflictException('A payment attempt is already in progress for this invoice');
      if (lockedInvoice.status !== 'OPEN' || lockedInvoice.amountPaidMinor !== 0n || lockedInvoice.totalMinor <= 0n) throw new ConflictException('Billing invoice is not payable through this payment flow');
      const id = randomUUID();
      const created = await tx.billingPaymentAttempt.create({ data: { id, billingCustomerId: lockedInvoice.billingCustomerId, organizationId, subscriptionTermId: lockedInvoice.subscriptionTermId, invoiceId, idempotencyKey, requestFingerprint, provider: input.provider, providerPaymentId: id, status: 'REQUIRES_ACTION', amountMinor: lockedInvoice.totalMinor - lockedInvoice.amountPaidMinor, currency: lockedInvoice.currency } });
      await tx.auditEvent.create({ data: { id: randomUUID(), action: 'BILLING_PAYMENT_ATTEMPT_CREATED', actorUserId: principal.userId, organizationId, targetType: 'BillingPaymentAttempt', targetId: created.id, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { invoiceId, provider: input.provider, amountMinor: created.amountMinor.toString(), currency: created.currency.trim() } } });
      await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'billing.payment_attempt.created', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'BillingPaymentAttempt', id: created.id }, organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'fairscale-billing-payment', payload: { invoiceId, provider: input.provider, amountMinor: created.amountMinor.toString(), currency: created.currency.trim(), renewal: true } }));
      return created;
    });
    if (['REQUIRES_ACTION', 'PROCESSING'].includes(attempt.status)) {
      const intent = await this.pawapay.createPaymentIntent({ paymentAttemptId: attempt.providerPaymentId ?? attempt.id, amountMinor: attempt.amountMinor, currency: attempt.currency.trim(), details: { phoneNumber: input.phoneNumber!, networkProvider: input.networkProvider! } });
      await this.prisma.billingPaymentAttempt.updateMany({
        where: { id: attempt.id, status: { in: ['REQUIRES_ACTION', 'PROCESSING'] } },
        data: intent.status === 'FAILED' ? { status: 'FAILED', failureCode: 'PROVIDER_REJECTED' } : { status: 'PROCESSING' },
      });
      const updated = await this.prisma.billingPaymentAttempt.findUniqueOrThrow({ where: { id: attempt.id } });
      return this.serializePaymentAttempt(updated);
    }
    return this.serializePaymentAttempt(attempt);
  }

  async capacity(principal: AuthPrincipal, organizationId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:read');
    const now = new Date();
    const subscription = await this.prisma.subscription.findFirst({ where: { organizationId, productCode: LEGACY_PRODUCT_CODE, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] }, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }], include: { planVersion: true } });
    if (!subscription) throw new ConflictException('Organization has no effective subscription');
    const fairScale = subscription.planVersion.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(organizationId);
    const price = fairScale ? await this.prisma.priceVersion.findFirst({ where: { productCode: LEGACY_PRODUCT_CODE, planCode: subscription.planVersion.planCode, billingPeriod: 'MONTHLY', status: 'ACTIVE', currency: 'USD' }, orderBy: { version: 'desc' } }) : null;
    const legacyQuota = await this.prisma.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: subscription.planVersionId, quotaCode: 'MAX_ESTABLISHMENTS' } }, select: { limitValue: true } });
    if (!price && !legacyQuota) throw new ConflictException('Establishment capacity catalog is not available');
    const activeEstablishments = await this.prisma.establishment.count({ where: { organizationId, status: 'ACTIVE' } });
    const addonRows = await this.prisma.billingSubscriptionAddon.findMany({ where: { organizationId, status: 'ACTIVE', startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }], subscriptionTerm: { status: { in: ['ACTIVE', 'PAST_DUE'] }, currentPeriodStart: { lte: now }, OR: [{ currentPeriodEnd: { gt: now } }, { currentPeriodEnd: now }] } }, select: { quantity: true } });
    const addonEstablishments = addonRows.reduce((total, addon) => total + addon.quantity, 0);
    const includedEstablishments = price?.includedEstablishments ?? Number(legacyQuota!.limitValue);
    const effectiveEstablishments = includedEstablishments + addonEstablishments;
    return { organizationId, planCode: subscription.planVersion.planCode, includedEstablishments, activeEstablishments, addonEstablishments, effectiveEstablishments, overCapacity: activeEstablishments > effectiveEstablishments, currency: price?.currency.trim() ?? subscription.planVersion.currency.trim() };
  }

  async estimateCapacity(principal: AuthPrincipal, organizationId: string, input: EstimateBillingCapacityDto): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'billing:read');
    if (!Number.isSafeInteger(input.activeEstablishmentCount) || input.activeEstablishmentCount < 1 || !Number.isSafeInteger(input.addonEstablishmentCount) || input.addonEstablishmentCount < 0) throw new BadRequestException('Capacity counts are invalid');
    const subscription = await this.prisma.subscription.findFirst({ where: { organizationId, productCode: LEGACY_PRODUCT_CODE, status: { in: ['TRIALING', 'ACTIVE', 'PAST_DUE'] } }, orderBy: { startsAt: 'desc' }, include: { planVersion: true } });
    if (!subscription) throw new ConflictException('Organization has no effective subscription');
    const fairScale = subscription.planVersion.planCode !== 'CONNECT' && await this.hasVerifiedFairScaleCustomer(organizationId);
    const price = fairScale ? await this.prisma.priceVersion.findFirst({ where: { productCode: LEGACY_PRODUCT_CODE, planCode: subscription.planVersion.planCode, billingPeriod: 'MONTHLY', status: 'ACTIVE', currency: 'USD' }, orderBy: { version: 'desc' } }) : null;
    const legacyQuota = await this.prisma.planVersionQuota.findUnique({ where: { planVersionId_quotaCode: { planVersionId: subscription.planVersionId, quotaCode: 'MAX_ESTABLISHMENTS' } }, select: { limitValue: true } });
    if (!price && !legacyQuota) throw new ConflictException('Establishment capacity catalog is not available');
    const includedEstablishments = price?.includedEstablishments ?? Number(legacyQuota!.limitValue);
    const effectiveEstablishments = includedEstablishments + input.addonEstablishmentCount;
    return { organizationId, planCode: subscription.planVersion.planCode, includedEstablishments, activeEstablishments: input.activeEstablishmentCount, addonEstablishments: input.addonEstablishmentCount, effectiveEstablishments, overCapacity: input.activeEstablishmentCount > effectiveEstablishments, currency: price?.currency.trim() ?? subscription.planVersion.currency.trim() };
  }

  private async ensureBillingCustomer(tx: Prisma.TransactionClient, organizationId: string, welcomePromotionEligible: boolean): Promise<{ id: string }> {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM organizations WHERE id = ${organizationId}::uuid FOR UPDATE`);
    const linked = await tx.billingCustomerOrganization.findFirst({ where: { organizationId }, select: { billingCustomerId: true } });
    if (linked) return { id: linked.billingCustomerId };
    const organization = await tx.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { name: true } });
    const customerId = randomUUID();
    await tx.billingCustomer.create({ data: { id: customerId, identityKey: `organization:${organizationId}`, displayName: organization.name, organizations: { create: { organizationId, role: 'OWNER', evidenceJson: { source: 'organization-ownership' } } }, ...(welcomePromotionEligible ? { promotionEligibility: { create: { id: randomUUID(), promotionCode: welcomePromotion, firstEligibleAt: new Date() } } } : {}) } });
    return { id: customerId };
  }

  private async reservePromotion(tx: Prisma.TransactionClient, customerId: string, period: FairScaleBillingPeriod, price: { baseAmountMinor: bigint; welcomeAmountMinor: bigint; annualDiscountAmountMinor: bigint }): Promise<{ code: FairScalePromotion; redemptionId?: string }> {
    if (period === 'YEARLY') return price.annualDiscountAmountMinor > 0n ? { code: annualPromotion } : { code: 'NONE' };
    if (price.welcomeAmountMinor >= price.baseAmountMinor) return { code: 'NONE' };
    const now = new Date();
    await tx.$queryRaw(Prisma.sql`SELECT id FROM billing_customers WHERE id = ${customerId}::uuid FOR UPDATE`);
    await tx.billingPromotionRedemption.updateMany({
      where: {
        billingCustomerId: customerId,
        promotionCode: welcomePromotion,
        billingPeriod: 'MONTHLY',
        status: 'RESERVED',
        OR: [
          { quote: { status: 'ISSUED', expiresAt: { lt: now } } },
          { quoteId: null, reservedAt: { lt: new Date(now.getTime() - quoteLifetimeMs) } },
        ],
      },
      data: { status: 'RELEASED', releasedAt: now },
    });
    const eligibility = await tx.billingPromotionEligibility.findUnique({ where: { billingCustomerId_promotionCode: { billingCustomerId: customerId, promotionCode: welcomePromotion } } });
    if (!eligibility?.eligible || eligibility.monthlyPaidCount >= 3) return { code: 'NONE' };
    const reserved = await tx.billingPromotionRedemption.count({ where: { billingCustomerId: customerId, promotionCode: welcomePromotion, billingPeriod: 'MONTHLY', status: { in: ['RESERVED', 'CONSUMED'] } } });
    if (reserved >= 3) return { code: 'NONE' };
    const sequence = reserved + 1;
    const redemptionId = randomUUID();
    await tx.billingPromotionRedemption.create({ data: { id: redemptionId, billingCustomerId: customerId, promotionCode: welcomePromotion, billingPeriod: 'MONTHLY', sequence, amountMinor: 0n, status: 'RESERVED' } });
    return { code: welcomePromotion, redemptionId };
  }

  private async hasVerifiedFairScaleCustomer(organizationId: string): Promise<boolean> {
    const link = await this.prisma.billingCustomerOrganization.findFirst({ where: { organizationId, billingCustomer: { status: 'VERIFIED' } }, select: { billingCustomerId: true } });
    return Boolean(link);
  }

  private lines(price: { baseAmountMinor: bigint }, amounts: ReturnType<typeof calculateFairScaleQuote>, period: FairScaleBillingPeriod): Prisma.BillingQuoteLineCreateWithoutQuoteInput[] {
    const lines: Prisma.BillingQuoteLineCreateWithoutQuoteInput[] = [{ id: randomUUID(), code: 'BASE_PLAN', description: `FairScale ${period.toLowerCase()} plan`, quantity: 1, unitAmountMinor: price.baseAmountMinor, discountAmountMinor: amounts.discountAmountMinor, totalAmountMinor: amounts.baseAmountMinor - amounts.discountAmountMinor, currency: 'USD' }];
    if (amounts.addonEstablishments > 0) lines.push({ id: randomUUID(), code: 'ESTABLISHMENT', description: 'Additional active establishment', quantity: amounts.addonEstablishments, unitAmountMinor: amounts.addonAmountMinor / BigInt(amounts.addonEstablishments), discountAmountMinor: 0n, totalAmountMinor: amounts.addonAmountMinor, currency: 'USD' });
    return lines;
  }

  private serializeQuote(quote: { id: string; organizationId: string; planCode: string; billingPeriod: BillingPeriod; currency: string; catalogVersion: number; baseAmountMinor: bigint; discountAmountMinor: bigint; addonAmountMinor: bigint; totalAmountMinor: bigint; activeEstablishmentCount: number; includedEstablishments: number; addonEstablishments: number; promotionCode: string | null; promotionStatus: string; expiresAt: Date; createdAt: Date; lines: Array<{ code: string; description: string; quantity: number; unitAmountMinor: bigint; discountAmountMinor: bigint; totalAmountMinor: bigint }> }): unknown {
    return { id: quote.id, organizationId: quote.organizationId, planCode: quote.planCode, billingPeriod: quote.billingPeriod, currency: quote.currency.trim(), catalogVersion: quote.catalogVersion, baseAmountMinor: Number(quote.baseAmountMinor), discountAmountMinor: Number(quote.discountAmountMinor), addonAmountMinor: Number(quote.addonAmountMinor), totalAmountMinor: Number(quote.totalAmountMinor), activeEstablishmentCount: quote.activeEstablishmentCount, includedEstablishments: quote.includedEstablishments, addonEstablishments: quote.addonEstablishments, promotionCode: quote.promotionCode, promotionStatus: quote.promotionStatus, lines: quote.lines.map((line) => ({ code: line.code, description: line.description, quantity: line.quantity, unitAmountMinor: Number(line.unitAmountMinor), discountAmountMinor: Number(line.discountAmountMinor), totalAmountMinor: Number(line.totalAmountMinor) })), expiresAt: quote.expiresAt.toISOString(), createdAt: quote.createdAt.toISOString() };
  }

  private validateQuoteInput(input: CreateBillingQuoteDto, rawKey?: string): void {
    if (!planCodes.has(input.planCode)) throw new BadRequestException('planCode is invalid');
    if (!billingPeriods.has(input.billingPeriod)) throw new BadRequestException('billingPeriod is invalid');
    if (!Number.isSafeInteger(input.activeEstablishmentCount) || input.activeEstablishmentCount < 1) throw new BadRequestException('activeEstablishmentCount is invalid');
    if (!rawKey?.trim() || rawKey.length > 200 || /[\r\n]/.test(rawKey)) throw new BadRequestException('Idempotency-Key is required and invalid');
  }

  private requireIdempotencyKey(rawKey?: string): string {
    if (!rawKey?.trim() || rawKey.length > 200 || /[\r\n]/.test(rawKey)) throw new BadRequestException('Idempotency-Key is required and invalid');
    return rawKey.trim();
  }

  private serializeCheckoutOrder(order: { id: string; organizationId: string; quoteId: string; status: string; currency: string; amountMinor: bigint; expiresAt: Date; createdAt: Date }): unknown {
    return { id: order.id, organizationId: order.organizationId, quoteId: order.quoteId, status: order.status, currency: order.currency.trim(), amountMinor: Number(order.amountMinor), expiresAt: order.expiresAt.toISOString(), createdAt: order.createdAt.toISOString() };
  }

  private serializePaymentAttempt(attempt: { id: string; organizationId: string; provider: string; providerPaymentId: string | null; status: string; amountMinor: bigint; currency: string; failureCode: string | null; createdAt: Date }): unknown {
    return { id: attempt.id, organizationId: attempt.organizationId, provider: attempt.provider, providerPaymentId: attempt.providerPaymentId, status: attempt.status, amountMinor: Number(attempt.amountMinor), currency: attempt.currency.trim(), failureCode: attempt.failureCode, createdAt: attempt.createdAt.toISOString() };
  }

  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

  private paymentAttemptFingerprint(input: CreateBillingPaymentAttemptDto): string {
    const canonical = JSON.stringify({ provider: input.provider, phoneNumber: input.phoneNumber ?? null, networkProvider: input.networkProvider ?? null });
    if (input.provider === 'PAWAPAY_SANDBOX') {
      const secret = process.env.PAWAPAY_IDEMPOTENCY_HMAC_SECRET?.trim();
      if (!secret || secret.length < 32) throw new ConflictException('PawaPay idempotency protection is not configured');
      return createHmac('sha256', secret).update(canonical).digest('hex');
    }
    return createHash('sha256').update(canonical).digest('hex');
  }
}
