import { randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type AuditAction } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import type { AuthPrincipal, AuthorizationContext } from '../auth/auth.types.js';
import { AuthorizationService } from './authorization.service.js';
import type { CreateEstablishmentDto, CreateOrganizationDto, UpdateEstablishmentDto, UpdateOrganizationDto } from './organization.dto.js';
import type { UpdateMembershipDto } from './membership.dto.js';
import type { CreateOwnerTransferDto } from './owner-transfer.dto.js';
import { EffectiveEntitlementsService } from '../entitlements/effective-entitlements.service.js';
import { QuotaService } from '../entitlements/quota.service.js';
import { SubscriptionService } from '../entitlements/subscription.service.js';
import { isProductCode, type ProductCode } from '../products/product-code.js';

const OWNER_TRANSFER_EXPIRY_MS = 7 * 24 * 60 * 60 * 1000;

@Injectable()
export class OrganizationService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly outbox: PrismaOutboxWriter,
    private readonly entitlements: EffectiveEntitlementsService,
    private readonly quotasService: QuotaService,
    private readonly subscriptions: SubscriptionService,
  ) {}

  async create(principal: AuthPrincipal, input: CreateOrganizationDto): Promise<unknown> {
    const organizationId = randomUUID();
    const establishmentId = randomUUID();
    const membershipId = randomUUID();
    const context = currentEventContext() ?? createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const organization = await tx.organization.create({ data: {
          id: organizationId, businessTypeCode: input.businessTypeCode, name: input.name.trim(),
          ...(input.legalName ? { legalName: input.legalName.trim() } : {}), handle: input.handle,
          defaultCurrency: input.defaultCurrency,
        } });
        const planCode = 'CONNECT';
        const planVersion = await tx.planVersion.findFirst({
          where: { productCode: 'MONARQUE_CONNECT', planCode, billingPeriod: 'MONTHLY', status: 'ACTIVE', publishedAt: { not: null } },
          orderBy: [{ version: 'desc' }, { publishedAt: 'desc' }],
          select: { id: true },
        });
        if (!planVersion) throw new ConflictException('Requested plan is not available');
        await this.subscriptions.createInTransaction(tx, { organizationId, planVersionId: planVersion.id, startsAt: organization.createdAt, status: 'ACTIVE' }, context);
        await this.quotasService.assertSharedCapacity(tx, { organizationId, quotaCode: 'MAX_ESTABLISHMENTS', additional: 1n, at: organization.createdAt });
        await this.quotasService.assertSharedCapacity(tx, { organizationId, quotaCode: 'MAX_USERS', additional: 1n, at: organization.createdAt });
        const establishment = await tx.establishment.create({ data: {
          id: establishmentId, organizationId, code: input.establishmentCode ?? 'HEAD-OFFICE',
          name: input.establishmentName.trim(), type: input.establishmentType ?? 'HEAD_OFFICE', isPrimary: true,
        } });
        await tx.membership.create({ data: { id: membershipId, organizationId, userId: principal.userId, role: 'OWNER', scopeMode: 'ALL_ESTABLISHMENTS' } });
        await tx.auditEvent.create({ data: {
          id: randomUUID(), action: 'ORGANIZATION_CREATED', actorUserId: principal.userId, organizationId,
          targetType: 'Organization', targetId: organizationId, requestId: context.requestId ?? null,
          correlationId: context.correlationId, metadataJson: { businessTypeCode: input.businessTypeCode, planCode },
        } });
        await this.outbox.enqueue(tx, createDomainEvent({
          eventType: 'organization.created', eventVersion: 1, occurredAt: new Date().toISOString(),
          actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Organization', id: organizationId },
          organizationId, correlationId: context.correlationId, ...(context.requestId ? { requestId: context.requestId } : {}),
          dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-audit',
          payload: { businessTypeCode: input.businessTypeCode, establishmentId, planCode },
        }));
        return { id: organization.id, name: organization.name, handle: organization.handle, defaultCurrency: organization.defaultCurrency, planCode, establishment };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2002' || error.code === 'P2003')) {
        if (process.env.NODE_ENV === 'test') {
          console.error(`[organization-create-test-diagnostic] ${JSON.stringify({
            prismaCode: error.code,
            modelName: error.meta?.modelName ?? null,
            target: error.meta?.target ?? null,
            fieldName: error.meta?.field_name ?? null,
            constraint: error.meta?.constraint ?? null,
          })}`);
        }
        throw new ConflictException('Organization data conflicts with an existing record');
      }
      throw error;
    }
  }

  async list(principal: AuthPrincipal): Promise<unknown[]> {
    return this.prisma.organization.findMany({
      where: { status: 'ACTIVE', memberships: { some: { userId: principal.userId, status: 'ACTIVE' } } },
      orderBy: { name: 'asc' }, select: { id: true, name: true, handle: true, defaultCurrency: true, businessTypeCode: true, status: true },
    });
  }

  async get(principal: AuthPrincipal, organizationId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'organization:read');
    const organization = await this.prisma.organization.findFirst({ where: { id: organizationId, status: 'ACTIVE' }, select: { id: true, name: true, legalName: true, handle: true, defaultCurrency: true, businessTypeCode: true, status: true } });
    if (!organization) throw new NotFoundException();
    return { ...organization, role: context.role, scopeMode: context.scopeMode };
  }

  async update(principal: AuthPrincipal, organizationId: string, input: UpdateOrganizationDto): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'organization:write');
    const eventContext = currentEventContext() ?? createRequestContext();
    return this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.update({ where: { id: organizationId }, data: { ...(input.name ? { name: input.name.trim() } : {}), ...(input.legalName !== undefined ? { legalName: input.legalName.trim() } : {}) }, select: { id: true, name: true, legalName: true, handle: true, defaultCurrency: true, businessTypeCode: true, status: true } });
      await tx.auditEvent.create({ data: { id: randomUUID(), action: 'ORGANIZATION_UPDATED', actorUserId: principal.userId, organizationId, targetType: 'Organization', targetId: organizationId, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { fields: Object.keys(input) } } });
      await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'organization.updated', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Organization', id: organizationId }, organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-audit', payload: { fields: Object.keys(input) } }));
      return { ...organization, role: context.role, scopeMode: context.scopeMode };
    });
  }

  async establishments(principal: AuthPrincipal, organizationId: string): Promise<unknown[]> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'establishments:read');
    return this.prisma.establishment.findMany({
      where: { organizationId, status: 'ACTIVE', ...(context.scopeMode === 'SELECTED_ESTABLISHMENTS' ? { id: { in: Array.from(context.establishmentIds) } } : {}) },
      orderBy: [{ isPrimary: 'desc' }, { name: 'asc' }], select: { id: true, code: true, name: true, type: true, isPrimary: true, status: true },
    });
  }

  async createEstablishment(principal: AuthPrincipal, organizationId: string, input: CreateEstablishmentDto): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'establishments:write');
    const establishmentId = randomUUID();
    const eventContext = currentEventContext() ?? createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.quotasService.assertSharedCapacity(tx, { organizationId, quotaCode: 'MAX_ESTABLISHMENTS', additional: 1n });
        const establishment = await tx.establishment.create({ data: { id: establishmentId, organizationId, code: input.code, name: input.name.trim(), type: input.type } });
        await tx.auditEvent.create({ data: { id: randomUUID(), action: 'ESTABLISHMENT_CREATED', actorUserId: principal.userId, organizationId, establishmentId, targetType: 'Establishment', targetId: establishmentId, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { code: input.code, type: input.type } } });
        await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'establishment.created', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Establishment', id: establishmentId }, organizationId, establishmentId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-audit', payload: { code: input.code, type: input.type } }));
        return { id: establishment.id, code: establishment.code, name: establishment.name, type: establishment.type, isPrimary: establishment.isPrimary, status: establishment.status };
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('Establishment code already exists in this organization');
      throw error;
    }
  }

  async getEstablishment(principal: AuthPrincipal, organizationId: string, establishmentId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'establishments:read');
    await this.authorization.assertEstablishment(context, establishmentId);
    const establishment = await this.prisma.establishment.findFirst({ where: { id: establishmentId, organizationId, status: 'ACTIVE' }, select: { id: true, code: true, name: true, type: true, isPrimary: true, status: true } });
    if (!establishment) throw new NotFoundException();
    return establishment;
  }

  async updateEstablishment(principal: AuthPrincipal, organizationId: string, establishmentId: string, input: UpdateEstablishmentDto): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'establishments:write');
    await this.authorization.assertEstablishment(context, establishmentId);
    const eventContext = currentEventContext() ?? createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const establishment = await tx.establishment.update({ where: { id: establishmentId, organizationId }, data: { ...(input.name ? { name: input.name.trim() } : {}), ...(input.type ? { type: input.type } : {}) }, select: { id: true, code: true, name: true, type: true, isPrimary: true, status: true } });
        await tx.auditEvent.create({ data: { id: randomUUID(), action: 'ESTABLISHMENT_UPDATED', actorUserId: principal.userId, organizationId, establishmentId, targetType: 'Establishment', targetId: establishmentId, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { fields: Object.keys(input) } } });
        await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'establishment.updated', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Establishment', id: establishmentId }, organizationId, establishmentId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-audit', payload: { fields: Object.keys(input) } }));
        return establishment;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') throw new NotFoundException();
      throw error;
    }
  }

  async members(principal: AuthPrincipal, organizationId: string): Promise<unknown[]> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'organization:read');
    return this.prisma.membership.findMany({ where: { organizationId, status: { in: ['ACTIVE', 'INVITED'] } }, orderBy: { createdAt: 'asc' }, select: { id: true, role: true, scopeMode: true, status: true, user: { select: { id: true, email: true, firstName: true, lastName: true } }, scopeLinks: { select: { establishmentId: true } } } });
  }

  async updateMember(principal: AuthPrincipal, organizationId: string, membershipId: string, input: UpdateMembershipDto): Promise<unknown> {
    const actor = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(actor, 'memberships:write');
    const eventContext = currentEventContext() ?? createRequestContext();
    return this.prisma.$transaction(async (tx) => {
      const lockedOrganization = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM "organizations" WHERE id = ${organizationId}::uuid FOR UPDATE`,
      );
      if (lockedOrganization.length !== 1) throw new NotFoundException();

      const currentActor = await this.authorization.requireMembershipInTransaction(tx, principal, organizationId);
      this.authorization.assertPermission(currentActor, 'memberships:write');

      const target = await tx.membership.findFirst({
        where: { id: membershipId, organizationId },
        include: { scopeLinks: { select: { establishmentId: true } } },
      });
      if (!target) throw new NotFoundException();

      const nextRole = input.role ?? target.role;
      const nextStatus = input.status ?? target.status;
      const nextScopeMode = input.scopeMode ?? target.scopeMode;
      if (target.role === 'OWNER' && (nextRole !== target.role || nextStatus !== target.status)) {
        throw new ConflictException('Owner role and status changes require the explicit owner transfer workflow');
      }
      const establishmentIds = nextScopeMode === 'SELECTED_ESTABLISHMENTS'
        ? Array.from(new Set(input.establishmentIds ?? target.scopeLinks.map((scope) => scope.establishmentId)))
        : [];
      if (nextScopeMode === 'SELECTED_ESTABLISHMENTS' && establishmentIds.length === 0) throw new ConflictException('Selected scope requires at least one establishment');
      if (establishmentIds.length > 0) {
        const count = await tx.establishment.count({ where: { organizationId, status: 'ACTIVE', id: { in: establishmentIds } } });
        if (count !== establishmentIds.length) throw new ForbiddenException('Establishment scope is invalid');
      }
      if (target.status !== 'ACTIVE' && nextStatus === 'ACTIVE') {
        await this.quotasService.assertSharedCapacity(tx, { organizationId, quotaCode: 'MAX_USERS', additional: 1n });
      }
      const membership = await tx.membership.update({ where: { id: membershipId }, data: { role: nextRole, status: nextStatus, scopeMode: nextScopeMode } });
      await tx.membershipEstablishmentScope.deleteMany({ where: { membershipId } });
      if (establishmentIds.length > 0) await tx.membershipEstablishmentScope.createMany({ data: establishmentIds.map((establishmentId) => ({ membershipId, establishmentId, organizationId })) });
      await tx.auditEvent.create({ data: { id: randomUUID(), action: 'MEMBERSHIP_UPDATED', actorUserId: principal.userId, organizationId, targetType: 'Membership', targetId: membershipId, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { role: nextRole, status: nextStatus, scopeMode: nextScopeMode } } });
      await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'membership.updated', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Membership', id: membershipId }, organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-audit', payload: { role: nextRole, status: nextStatus, scopeMode: nextScopeMode } }));
      return { id: membership.id, role: membership.role, status: membership.status, scopeMode: membership.scopeMode, establishmentIds };
    });
  }

  async getOwnerTransfer(principal: AuthPrincipal, organizationId: string): Promise<unknown> {
    const actor = await this.authorization.requireMembership(principal, organizationId);
    const transfer = await this.prisma.ownerTransfer.findFirst({
      where: { organizationId, status: 'PENDING', expiresAt: { gt: new Date() } },
      select: { id: true, status: true, sourceMembershipId: true, targetMembershipId: true, reason: true, expiresAt: true, createdAt: true, targetMembership: { select: { userId: true } } },
    });
    if (!transfer) return { transfer: null };
    if (actor.role !== 'OWNER' && transfer.targetMembership.userId !== principal.userId) throw new ForbiddenException('Owner transfer access denied');
    return { transfer: this.serializeOwnerTransfer(transfer) };
  }

  async createOwnerTransfer(principal: AuthPrincipal, organizationId: string, input: CreateOwnerTransferDto): Promise<unknown> {
    const actor = await this.authorization.requireMembership(principal, organizationId);
    if (actor.role !== 'OWNER') throw new ForbiddenException('Only an active owner can initiate an owner transfer');
    const reason = input.reason.trim();
    if (reason.length < 3) throw new BadRequestException('A transfer reason is required');
    const eventContext = this.ownerTransferEventContext();
    return this.prisma.$transaction(async (tx) => {
      const lockedOrganization = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM "organizations" WHERE id = ${organizationId}::uuid FOR UPDATE`,
      );
      if (lockedOrganization.length !== 1) throw new NotFoundException();
      const currentActor = await this.authorization.requireMembershipInTransaction(tx, principal, organizationId);
      if (currentActor.role !== 'OWNER') throw new ForbiddenException('Only an active owner can initiate an owner transfer');

      const target = await tx.membership.findFirst({ where: { id: input.targetMembershipId, organizationId, status: 'ACTIVE', role: { not: 'OWNER' }, user: { status: 'ACTIVE' } }, select: { id: true, userId: true } });
      if (!target) throw new NotFoundException('Active non-owner membership not found');
      if (target.userId === principal.userId) throw new ConflictException('An owner cannot transfer ownership to themselves');

      const now = new Date();
      const expired = await tx.ownerTransfer.findMany({ where: { organizationId, status: 'PENDING', expiresAt: { lte: now } }, select: { id: true, sourceMembershipId: true, targetMembershipId: true } });
      for (const oldTransfer of expired) {
        await tx.ownerTransfer.update({ where: { id: oldTransfer.id }, data: { status: 'EXPIRED' } });
        await this.recordOwnerTransferEvent(tx, principal, organizationId, oldTransfer.id, eventContext, 'OWNER_TRANSFER_EXPIRED', 'membership.owner_transfer.expired', {
          sourceMembershipId: oldTransfer.sourceMembershipId,
          targetMembershipId: oldTransfer.targetMembershipId,
        });
      }

      const existing = await tx.ownerTransfer.findFirst({ where: { organizationId, status: 'PENDING' } });
      if (existing) {
        if (existing.sourceMembershipId === currentActor.membershipId && existing.targetMembershipId === target.id && existing.reason === reason) {
          return this.serializeOwnerTransfer(existing);
        }
        throw new ConflictException('An owner transfer is already pending for this organization');
      }

      const transfer = await tx.ownerTransfer.create({ data: {
        id: randomUUID(), organizationId, sourceMembershipId: currentActor.membershipId,
        targetMembershipId: target.id, reason, expiresAt: new Date(now.getTime() + OWNER_TRANSFER_EXPIRY_MS),
      } });
      await this.recordOwnerTransferEvent(tx, principal, organizationId, transfer.id, eventContext, 'OWNER_TRANSFER_REQUESTED', 'membership.owner_transfer.requested', {
        sourceMembershipId: transfer.sourceMembershipId,
        targetMembershipId: transfer.targetMembershipId,
      });
      return this.serializeOwnerTransfer(transfer);
    });
  }

  async acceptOwnerTransfer(principal: AuthPrincipal, organizationId: string, transferId: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    const eventContext = this.ownerTransferEventContext();
    const result = await this.prisma.$transaction(async (tx) => {
      const lockedOrganization = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM "organizations" WHERE id = ${organizationId}::uuid FOR UPDATE`,
      );
      if (lockedOrganization.length !== 1) throw new NotFoundException();
      const actor = await this.authorization.requireMembershipInTransaction(tx, principal, organizationId);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "owner_transfer_requests" WHERE id = ${transferId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
      const transfer = await tx.ownerTransfer.findFirst({ where: { id: transferId, organizationId }, include: { sourceMembership: { include: { user: { select: { status: true } } } }, targetMembership: true } });
      if (!transfer || transfer.targetMembershipId !== actor.membershipId) throw new NotFoundException();
      if (transfer.status === 'ACCEPTED') return { status: 'ACCEPTED', transferId, sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId };
      if (transfer.status !== 'PENDING') throw new ConflictException(`Owner transfer is ${transfer.status.toLowerCase()}`);
      if (transfer.expiresAt <= new Date()) {
        await tx.ownerTransfer.update({ where: { id: transfer.id }, data: { status: 'EXPIRED' } });
        await this.recordOwnerTransferEvent(tx, principal, organizationId, transfer.id, eventContext, 'OWNER_TRANSFER_EXPIRED', 'membership.owner_transfer.expired', {
          sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId,
        });
        return { status: 'EXPIRED', transferId };
      }
      if (transfer.sourceMembership.status !== 'ACTIVE' || transfer.sourceMembership.user.status !== 'ACTIVE' || transfer.sourceMembership.role !== 'OWNER') throw new ConflictException('The initiating owner is no longer eligible to transfer ownership');
      if (transfer.targetMembership.status !== 'ACTIVE' || transfer.targetMembership.role === 'OWNER' || transfer.targetMembership.userId !== principal.userId) throw new ConflictException('The recipient membership is no longer eligible');

      await tx.membership.update({ where: { id: transfer.sourceMembershipId }, data: { role: 'ADMIN' } });
      await tx.membership.update({ where: { id: transfer.targetMembershipId }, data: { role: 'OWNER', scopeMode: 'ALL_ESTABLISHMENTS' } });
      await tx.membershipEstablishmentScope.deleteMany({ where: { membershipId: transfer.targetMembershipId } });
      await tx.ownerTransfer.update({ where: { id: transfer.id }, data: { status: 'ACCEPTED', acceptedAt: new Date() } });
      await this.recordOwnerTransferEvent(tx, principal, organizationId, transfer.id, eventContext, 'OWNER_TRANSFER_ACCEPTED', 'membership.owner_transfer.accepted', {
        sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId,
      });
      return { status: 'ACCEPTED', transferId, sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId };
    });
    if (result.status === 'EXPIRED') throw new ConflictException('Owner transfer has expired');
    return result;
  }

  async rejectOwnerTransfer(principal: AuthPrincipal, organizationId: string, transferId: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    const eventContext = this.ownerTransferEventContext();
    const result = await this.prisma.$transaction(async (tx) => {
      const lockedOrganization = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM "organizations" WHERE id = ${organizationId}::uuid FOR UPDATE`,
      );
      if (lockedOrganization.length !== 1) throw new NotFoundException();
      const actor = await this.authorization.requireMembershipInTransaction(tx, principal, organizationId);
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "owner_transfer_requests" WHERE id = ${transferId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
      const transfer = await tx.ownerTransfer.findFirst({ where: { id: transferId, organizationId } });
      if (!transfer || transfer.targetMembershipId !== actor.membershipId) throw new NotFoundException();
      if (transfer.status === 'REJECTED') return { status: 'REJECTED', transferId };
      if (transfer.status !== 'PENDING') throw new ConflictException(`Owner transfer is ${transfer.status.toLowerCase()}`);
      if (transfer.expiresAt <= new Date()) {
        await tx.ownerTransfer.update({ where: { id: transfer.id }, data: { status: 'EXPIRED' } });
        await this.recordOwnerTransferEvent(tx, principal, organizationId, transfer.id, eventContext, 'OWNER_TRANSFER_EXPIRED', 'membership.owner_transfer.expired', {
          sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId,
        });
        return { status: 'EXPIRED', transferId };
      }
      await tx.ownerTransfer.update({ where: { id: transfer.id }, data: { status: 'REJECTED', rejectedAt: new Date() } });
      await this.recordOwnerTransferEvent(tx, principal, organizationId, transfer.id, eventContext, 'OWNER_TRANSFER_REJECTED', 'membership.owner_transfer.rejected', {
        sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId,
      });
      return { status: 'REJECTED', transferId };
    });
    if (result.status === 'EXPIRED') throw new ConflictException('Owner transfer has expired');
    return result;
  }

  async cancelOwnerTransfer(principal: AuthPrincipal, organizationId: string, transferId: string): Promise<unknown> {
    await this.authorization.requireMembership(principal, organizationId);
    const eventContext = this.ownerTransferEventContext();
    const result = await this.prisma.$transaction(async (tx) => {
      const lockedOrganization = await tx.$queryRaw<Array<{ id: string }>>(
        Prisma.sql`SELECT id FROM "organizations" WHERE id = ${organizationId}::uuid FOR UPDATE`,
      );
      if (lockedOrganization.length !== 1) throw new NotFoundException();
      const actor = await this.authorization.requireMembershipInTransaction(tx, principal, organizationId);
      if (actor.role !== 'OWNER') throw new ForbiddenException('Only the initiating owner can cancel the transfer');
      await tx.$queryRaw(Prisma.sql`SELECT id FROM "owner_transfer_requests" WHERE id = ${transferId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`);
      const transfer = await tx.ownerTransfer.findFirst({ where: { id: transferId, organizationId } });
      if (!transfer || transfer.sourceMembershipId !== actor.membershipId) throw new NotFoundException();
      if (transfer.status === 'CANCELED') return { status: 'CANCELED', transferId };
      if (transfer.status !== 'PENDING') throw new ConflictException(`Owner transfer is ${transfer.status.toLowerCase()}`);
      if (transfer.expiresAt <= new Date()) {
        await tx.ownerTransfer.update({ where: { id: transfer.id }, data: { status: 'EXPIRED' } });
        await this.recordOwnerTransferEvent(tx, principal, organizationId, transfer.id, eventContext, 'OWNER_TRANSFER_EXPIRED', 'membership.owner_transfer.expired', {
          sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId,
        });
        return { status: 'EXPIRED', transferId };
      }
      await tx.ownerTransfer.update({ where: { id: transfer.id }, data: { status: 'CANCELED', canceledAt: new Date() } });
      await this.recordOwnerTransferEvent(tx, principal, organizationId, transfer.id, eventContext, 'OWNER_TRANSFER_CANCELED', 'membership.owner_transfer.canceled', {
        sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId,
      });
      return { status: 'CANCELED', transferId };
    });
    if (result.status === 'EXPIRED') throw new ConflictException('Owner transfer has expired');
    return result;
  }

  async capabilities(principal: AuthPrincipal, organizationId: string, activeEstablishmentId?: string): Promise<unknown> {
    const context: AuthorizationContext = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'capabilities:read');
    if (activeEstablishmentId) await this.authorization.assertEstablishment(context, activeEstablishmentId);
    const organization = await this.prisma.organization.findUniqueOrThrow({ where: { id: organizationId }, select: { businessTypeCode: true, defaultCurrency: true } });
    const establishments = await this.establishments(principal, organizationId);
    const effective = await this.entitlements.resolve(organizationId);
    return { ...effective, businessTypeCode: organization.businessTypeCode, defaultCurrency: organization.defaultCurrency, role: context.role, scopeMode: context.scopeMode, activeEstablishmentId: activeEstablishmentId ?? null, establishments, permissions: this.authorization.permissionsFor(context) };
  }

  private serializeOwnerTransfer(transfer: { id: string; status: string; sourceMembershipId: string; targetMembershipId: string; reason: string; expiresAt: Date; createdAt: Date }): Record<string, unknown> {
    return { id: transfer.id, status: transfer.status, sourceMembershipId: transfer.sourceMembershipId, targetMembershipId: transfer.targetMembershipId, reason: transfer.reason, expiresAt: transfer.expiresAt.toISOString(), createdAt: transfer.createdAt.toISOString() };
  }

  private ownerTransferEventContext(): ReturnType<typeof createRequestContext> {
    const context = currentEventContext();
    return context?.requestId ? { requestId: context.requestId, correlationId: context.correlationId } : createRequestContext();
  }

  private async recordOwnerTransferEvent(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    organizationId: string,
    transferId: string,
    eventContext: ReturnType<typeof createRequestContext>,
    action: AuditAction,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.auditEvent.create({ data: {
      id: randomUUID(), action, actorUserId: principal.userId, organizationId,
      targetType: 'OwnerTransfer', targetId: transferId,
      requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId,
      metadataJson: payload as Prisma.InputJsonValue,
    } });
    await this.outbox.enqueue(tx, createDomainEvent({
      eventType, eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId },
      aggregate: { type: 'OwnerTransfer', id: transferId }, organizationId,
      correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}),
      dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-owner-transfer', payload,
    }));
  }

  async modules(principal: AuthPrincipal, organizationId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'capabilities:read');
    return (await this.entitlements.resolve(organizationId)).modules;
  }

  async quotas(principal: AuthPrincipal, organizationId: string): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'capabilities:read');
    return this.quotasService.list(organizationId);
  }

  async updateModuleActivation(principal: AuthPrincipal, organizationId: string, moduleCode: string, enabled: boolean, reason: string): Promise<unknown> {
    return this.updateModuleActivationForProduct(principal, organizationId, 'MONARQUE_CONNECT', moduleCode, enabled, reason);
  }

  async updateModuleActivationForProduct(principal: AuthPrincipal, organizationId: string, productCode: ProductCode, moduleCode: string, enabled: boolean, reason: string): Promise<unknown> {
    if (!isProductCode(productCode)) throw new BadRequestException('Product code is invalid');
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'organization:write');
    if (!reason.trim()) throw new BadRequestException('Activation reason is required');
    const [product, productModule] = await Promise.all([
      this.prisma.productCatalog.findUnique({ where: { code: productCode }, select: { active: true } }),
      this.prisma.productModule.findUnique({ where: { productCode_moduleCode: { productCode, moduleCode } }, select: { module: { select: { code: true, isCore: true } } } }),
    ]);
    if (!product?.active) throw new NotFoundException('Product not found or inactive');
    if (!productModule) throw new NotFoundException('Module is not registered for this product');
    if (productModule.module.isCore) throw new BadRequestException('Core modules cannot be activated or deactivated');
    const projection = await this.entitlements.resolveForProduct(organizationId, productCode);
    const target = projection.modules.find((item) => item.code === moduleCode);
    if (!target) throw new NotFoundException();
    if (enabled && (!target.entitled || target.reason === 'MODULE_NOT_INCLUDED' || target.reason === 'NO_ACTIVE_SUBSCRIPTION' || target.reason === 'SUBSCRIPTION_INACTIVE' || target.reason === 'MODULE_RETIRED' || target.reason === 'DEPENDENCY_NOT_ENTITLED')) {
      throw new ForbiddenException('Module entitlement or dependencies are not active');
    }
    const eventContext = currentEventContext() ?? createRequestContext();
    return this.prisma.$transaction(async (tx) => {
      const activeProduct = await tx.productCatalog.findUnique({ where: { code: productCode }, select: { active: true } });
      if (!activeProduct?.active) throw new NotFoundException('Product not found or inactive');
      const current = await tx.organizationModuleActivation.findUnique({ where: { organizationId_productCode_moduleCode: { organizationId, productCode, moduleCode } }, select: { enabled: true } });
      const previousEnabled = current?.enabled ?? target.active;
      if (previousEnabled === enabled) return { moduleCode, enabled, changed: false };
      const activation = await tx.organizationModuleActivation.upsert({
        where: { organizationId_productCode_moduleCode: { organizationId, productCode, moduleCode } },
        update: { enabled },
        create: { id: randomUUID(), organizationId, productCode, moduleCode, enabled },
        select: { id: true },
      });
      await tx.auditEvent.create({ data: { id: randomUUID(), action: 'MODULE_ACTIVATION_CHANGED', actorUserId: principal.userId, organizationId, targetType: 'OrganizationModuleActivation', targetId: activation.id, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { ...(productCode === 'MONARQUE_CONNECT' ? {} : { productCode }), moduleCode, previousEnabled, enabled, reason } } });
      await this.outbox.enqueue(tx, createDomainEvent({ eventType: productCode === 'MONARQUE_CONNECT' ? 'module.activation_changed' : 'product.module.activation_changed', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Organization', id: organizationId }, organizationId, productCode, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'product-entitlements-module-activation', payload: { ...(productCode === 'MONARQUE_CONNECT' ? {} : { productCode }), moduleCode, previousEnabled, enabled, reason } }));
      return { ...(productCode === 'MONARQUE_CONNECT' ? {} : { productCode }), moduleCode, enabled, changed: true };
    });
  }

}
