import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { normalizeEmail } from '../auth/identity.js';
import { AuthorizationService } from './authorization.service.js';
import type { CreateInvitationDto } from './invitation.dto.js';
import { QuotaService } from '../entitlements/quota.service.js';

@Injectable()
export class InvitationService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: AuthorizationService, private readonly outbox: PrismaOutboxWriter, private readonly quotas: QuotaService) {}

  async create(principal: AuthPrincipal, organizationId: string, input: CreateInvitationDto): Promise<unknown> {
    const context = await this.authorization.requireMembership(principal, organizationId);
    this.authorization.assertPermission(context, 'memberships:write');
    const normalizedEmail = normalizeEmail(input.email);
    const token = randomBytes(32).toString('base64url');
    const invitationId = randomUUID();
    const eventContext = currentEventContext() ?? createRequestContext();
    const establishmentIds = input.scopeMode === 'SELECTED_ESTABLISHMENTS' ? Array.from(new Set(input.establishmentIds ?? [])) : [];
    if (input.scopeMode === 'SELECTED_ESTABLISHMENTS' && establishmentIds.length === 0) throw new ConflictException('Selected scope requires at least one establishment');
    try {
      const invitation = await this.prisma.$transaction(async (tx) => {
        if (establishmentIds.length > 0) {
          const count = await tx.establishment.count({ where: { organizationId, status: 'ACTIVE', id: { in: establishmentIds } } });
          if (count !== establishmentIds.length) throw new ForbiddenException('Establishment scope is invalid');
        }
        const created = await tx.invitation.create({ data: { id: invitationId, organizationId, email: input.email.trim(), normalizedEmail, role: input.role, scopeMode: input.scopeMode, tokenHash: this.hash(token), expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), createdBy: principal.userId } });
        if (establishmentIds.length > 0) await tx.invitationEstablishmentScope.createMany({ data: establishmentIds.map((establishmentId) => ({ invitationId, establishmentId, organizationId })) });
        await tx.auditEvent.create({ data: { id: randomUUID(), action: 'INVITATION_CREATED', actorUserId: principal.userId, organizationId, targetType: 'Invitation', targetId: invitationId, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { normalizedEmail, role: input.role, scopeMode: input.scopeMode } } });
        await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'membership.invitation.created', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Invitation', id: invitationId }, organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-audit', payload: { role: input.role, scopeMode: input.scopeMode } }));
        return created;
      });
      return { id: invitation.id, organizationId, email: invitation.email, role: invitation.role, scopeMode: invitation.scopeMode, expiresAt: invitation.expiresAt, token };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new ConflictException('An active invitation already exists');
      throw error;
    }
  }

  async accept(principal: AuthPrincipal, token: string, rawKey?: string): Promise<unknown> {
    const key = this.requireKey(rawKey);
    const tokenHash = this.hash(token);
    const payloadHash = this.commandHash(tokenHash);
    const eventContext = currentEventContext() ?? createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        // Serialize acceptance attempts before checking replay or capacity. Without
        // the row lock, a concurrent retry can observe PENDING, wait on the
        // organization quota lock, then fail capacity after the first request has
        // already created the membership instead of returning its idempotent result.
        const locked = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
          SELECT id FROM invitations WHERE token_hash = ${tokenHash} FOR UPDATE
        `);
        if (locked.length === 0) throw new NotFoundException('Invitation not found');
        const invitation = await tx.invitation.findUnique({ where: { tokenHash }, include: { scopeLinks: true } });
        if (!invitation) throw new NotFoundException('Invitation not found');
        const replay = await this.findCommand(tx, invitation.organizationId, principal.userId, key, payloadHash);
        if (replay) return this.membershipResponse(tx, invitation.organizationId, replay.resourceId);
        const user = await tx.user.findUnique({ where: { id: principal.userId }, select: { normalizedEmail: true, status: true } });
        if (!user || user.status !== 'ACTIVE' || invitation.normalizedEmail !== user.normalizedEmail) throw new NotFoundException('Invitation not found');
        if (invitation.status !== 'PENDING' || invitation.expiresAt <= new Date()) {
          if (invitation.status === 'PENDING') await tx.invitation.update({ where: { id: invitation.id }, data: { status: 'EXPIRED' } });
          throw new ConflictException('Invitation is no longer valid');
        }
        const existing = await tx.membership.findUnique({ where: { organizationId_userId: { organizationId: invitation.organizationId, userId: principal.userId } } });
        if (existing) throw new ConflictException('User already has a membership in this organization');
        const membershipId = randomUUID();
        await this.quotas.assertSharedCapacity(tx, { organizationId: invitation.organizationId, quotaCode: 'MAX_USERS', additional: 1n });
        await tx.membership.create({ data: { id: membershipId, organizationId: invitation.organizationId, userId: principal.userId, role: invitation.role, scopeMode: invitation.scopeMode } });
        if (invitation.scopeMode === 'SELECTED_ESTABLISHMENTS') await tx.membershipEstablishmentScope.createMany({ data: invitation.scopeLinks.map((scope) => ({ membershipId, establishmentId: scope.establishmentId, organizationId: invitation.organizationId })) });
        await tx.invitation.update({ where: { id: invitation.id }, data: { status: 'ACCEPTED', acceptedAt: new Date() } });
        await tx.phase8IdempotencyKey.create({ data: { id: randomUUID(), organizationId: invitation.organizationId, actorUserId: principal.userId, operation: 'MEMBERSHIP_INVITATION_ACCEPT', key, payloadHash, resourceType: 'Membership', resourceId: membershipId } });
        await tx.auditEvent.create({ data: { id: randomUUID(), action: 'INVITATION_ACCEPTED', actorUserId: principal.userId, organizationId: invitation.organizationId, targetType: 'Invitation', targetId: invitation.id, requestId: eventContext.requestId ?? null, correlationId: eventContext.correlationId, metadataJson: { membershipId } } });
        await this.outbox.enqueue(tx, createDomainEvent({ eventType: 'membership.invitation.accepted', eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Membership', id: membershipId }, organizationId: invitation.organizationId, correlationId: eventContext.correlationId, ...(eventContext.requestId ? { requestId: eventContext.requestId } : {}), dataClassification: 'CONFIDENTIAL', purpose: 'identity-tenancy-audit', payload: { membershipId, invitationId: invitation.id } }));
        return { organizationId: invitation.organizationId, membershipId, role: invitation.role, scopeMode: invitation.scopeMode };
      });
    } catch (error) {
      if (this.isUnique(error)) {
        const invitation = await this.prisma.invitation.findUnique({ where: { tokenHash }, select: { organizationId: true } });
        if (invitation) return this.replay(principal, invitation.organizationId, key, payloadHash);
      }
      throw error;
    }
  }

  private hash(token: string): string { return createHash('sha256').update(token).digest('hex'); }

  private commandHash(tokenHash: string): string { return createHash('sha256').update(JSON.stringify({ operation: 'MEMBERSHIP_INVITATION_ACCEPT', tokenHash })).digest('hex'); }

  private requireKey(value?: string): string {
    const key = value?.trim();
    if (!key || key.length < 16 || key.length > 200 || /[\r\n]/.test(value ?? '')) throw new BadRequestException('Idempotency-Key is required and invalid');
    return key;
  }

  private async findCommand(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, key: string, payloadHash: string): Promise<{ resourceId: string } | null> {
    const command = await tx.phase8IdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId, operation: 'MEMBERSHIP_INVITATION_ACCEPT', key } }, select: { resourceId: true, payloadHash: true } });
    if (!command) return null;
    if (command.payloadHash !== payloadHash) throw new ConflictException('Idempotency-Key was already used with a different command');
    return command;
  }

  private async replay(principal: AuthPrincipal, organizationId: string, key: string, payloadHash: string): Promise<unknown> {
    const command = await this.prisma.phase8IdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId: principal.userId, operation: 'MEMBERSHIP_INVITATION_ACCEPT', key } }, select: { resourceId: true, payloadHash: true } });
    if (!command || command.payloadHash !== payloadHash) throw new ConflictException('Idempotency-Key could not be replayed');
    return this.membershipResponse(this.prisma, organizationId, command.resourceId);
  }

  private async membershipResponse(client: PrismaService | Prisma.TransactionClient, organizationId: string, membershipId: string): Promise<unknown> {
    const membership = await client.membership.findFirst({ where: { id: membershipId, organizationId }, select: { organizationId: true, id: true, role: true, scopeMode: true } });
    if (!membership) throw new NotFoundException('Membership not found');
    return { organizationId: membership.organizationId, membershipId: membership.id, role: membership.role, scopeMode: membership.scopeMode };
  }

  private isUnique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'; }
}
