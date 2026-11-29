import { createHash, randomUUID } from 'node:crypto';
import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, type AuditAction, type LeadStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service.js';
import { createDomainEvent } from '../events/domain-event.factory.js';
import { createRequestContext, currentEventContext } from '../events/event-context.js';
import { PrismaOutboxWriter } from '../events/prisma-outbox.writer.js';
import type { AuthPrincipal } from '../auth/auth.types.js';
import { AuthorizationService } from '../tenancy/authorization.service.js';
import type { CreateLeadDto, LeadListQuery, TransitionLeadDto } from './lead.dto.js';

type LeadCursor = { createdAt: string; id: string };

@Injectable()
export class LeadService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: AuthorizationService, private readonly outbox: PrismaOutboxWriter) {}

  async list(principal: AuthPrincipal, organizationId: string, query: LeadListQuery): Promise<unknown> {
    await this.authorization.requireModule(principal, organizationId, 'CRM', 'crm:read');
    const limit = query.limit ?? 20;
    const cursor = query.cursor ? this.decodeCursor(query.cursor) : undefined;
    const rows = await this.prisma.lead.findMany({
      where: {
        organizationId,
        active: true,
        ...(query.status ? { status: query.status } : {}),
        ...((query.q || cursor) ? { AND: [ ...(query.q ? [{ OR: [{ displayName: { contains: query.q.trim(), mode: 'insensitive' as const } }, { email: { contains: query.q.trim(), mode: 'insensitive' as const } }] }] : []), ...(cursor ? [{ OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] }] : []) ] } : {}),
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
      select: this.select,
    });
    const items = rows.slice(0, limit).map((lead) => this.serialize(lead));
    const next = rows.length > limit ? rows[limit - 1] : undefined;
    return { items, nextCursor: next ? this.encodeCursor({ createdAt: next.createdAt.toISOString(), id: next.id }) : null };
  }

  async get(principal: AuthPrincipal, organizationId: string, leadId: string): Promise<unknown> {
    await this.authorization.requireModule(principal, organizationId, 'CRM', 'crm:read');
    return this.getForResponse(this.prisma, organizationId, leadId);
  }

  async create(principal: AuthPrincipal, organizationId: string, input: CreateLeadDto, rawKey?: string): Promise<unknown> {
    await this.authorization.requireModule(principal, organizationId, 'CRM', 'crm:write');
    const key = this.requireKey(rawKey);
    const normalized = {
      displayName: input.displayName.trim(),
      ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() } : {}),
      ...(input.phone !== undefined ? { phone: input.phone.trim() } : {}),
      ...(input.notes !== undefined ? { notes: input.notes.trim() } : {}),
      ...(input.partyId !== undefined ? { partyId: input.partyId } : {}),
      ...(input.networkInquiryId !== undefined ? { networkInquiryId: input.networkInquiryId } : {}),
    };
    const payloadHash = this.hash({ operation: 'CRM_LEAD_CREATE', input: normalized });
    if (input.partyId) {
      const party = await this.prisma.businessParty.findFirst({ where: { id: input.partyId, organizationId, active: true }, select: { id: true } });
      if (!party) throw new NotFoundException('Business party not found');
    }
    const eventContext = currentEventContext();
    const context = eventContext?.requestId ? { requestId: eventContext.requestId, correlationId: eventContext.correlationId } : createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const replay = await this.findCommand(tx, organizationId, principal.userId, 'CRM_LEAD_CREATE', key, payloadHash);
        if (replay) return this.getForResponse(tx, organizationId, replay.resourceId);
        const id = randomUUID();
        const lead = await tx.lead.create({ data: { id, organizationId, ...(normalized.partyId ? { partyId: normalized.partyId } : {}), ...(normalized.networkInquiryId ? { networkInquiryId: normalized.networkInquiryId } : {}), source: normalized.networkInquiryId ? 'NETWORK_INQUIRY' : 'DIRECT', displayName: normalized.displayName, ...(normalized.email !== undefined ? { email: normalized.email } : {}), ...(normalized.phone !== undefined ? { phone: normalized.phone } : {}), ...(normalized.notes !== undefined ? { notes: normalized.notes } : {}) }, select: this.select });
        await this.createCommand(tx, { organizationId, actorUserId: principal.userId, operation: 'CRM_LEAD_CREATE', key, payloadHash, resourceId: id });
        await this.recordMutation(tx, 'LEAD_CREATED', 'crm.lead.created', principal, organizationId, id, context, { status: lead.status, source: lead.source });
        return this.serialize(lead);
      });
    } catch (error) {
      if (this.isUnique(error)) return this.replay(principal, organizationId, 'CRM_LEAD_CREATE', key, payloadHash);
      throw error;
    }
  }

  async transition(principal: AuthPrincipal, organizationId: string, leadId: string, input: TransitionLeadDto, rawKey?: string): Promise<unknown> {
    await this.authorization.requireModule(principal, organizationId, 'CRM', 'crm:write');
    const key = this.requireKey(rawKey);
    const payloadHash = this.hash({ operation: 'CRM_LEAD_STATUS', leadId, status: input.status });
    const current = await this.prisma.lead.findFirst({ where: { id: leadId, organizationId }, select: { status: true } });
    if (!current) throw new NotFoundException();
    const eventContext = currentEventContext();
    const context = eventContext?.requestId ? { requestId: eventContext.requestId, correlationId: eventContext.correlationId } : createRequestContext();
    try {
      return await this.prisma.$transaction(async (tx) => {
        const replay = await this.findCommand(tx, organizationId, principal.userId, 'CRM_LEAD_STATUS', key, payloadHash);
        if (replay) return this.getForResponse(tx, organizationId, replay.resourceId);
        const latest = await tx.lead.findFirst({ where: { id: leadId, organizationId }, select: this.select });
        if (!latest) throw new NotFoundException();
        if (latest.status === input.status) {
          await this.createCommand(tx, { organizationId, actorUserId: principal.userId, operation: 'CRM_LEAD_STATUS', key, payloadHash, resourceId: leadId });
          return this.serialize(latest);
        }
        if (!this.isAllowedTransition(latest.status, input.status)) throw new BadRequestException(`Lead cannot transition from ${latest.status} to ${input.status}`);
        const changed = await tx.lead.updateMany({ where: { id: leadId, organizationId, status: latest.status }, data: { status: input.status } });
        if (changed.count === 0) throw new ConflictException('Lead was changed concurrently');
        const lead = await tx.lead.findFirstOrThrow({ where: { id: leadId, organizationId }, select: this.select });
        await this.createCommand(tx, { organizationId, actorUserId: principal.userId, operation: 'CRM_LEAD_STATUS', key, payloadHash, resourceId: leadId });
        await this.recordMutation(tx, 'LEAD_STATUS_CHANGED', 'crm.lead.status_changed', principal, organizationId, leadId, context, { previousStatus: latest.status, status: lead.status });
        return this.serialize(lead);
      });
    } catch (error) {
      if (this.isUnique(error)) return this.replay(principal, organizationId, 'CRM_LEAD_STATUS', key, payloadHash);
      throw error;
    }
  }

  private async recordMutation(tx: Prisma.TransactionClient, action: AuditAction, eventType: string, principal: AuthPrincipal, organizationId: string, leadId: string, context: { requestId: string; correlationId: string }, payload: Record<string, unknown>): Promise<void> {
    await tx.auditEvent.create({ data: { id: randomUUID(), action, actorUserId: principal.userId, organizationId, targetType: 'Lead', targetId: leadId, requestId: context.requestId, correlationId: context.correlationId, metadataJson: payload as Prisma.InputJsonValue } });
    await this.outbox.enqueue(tx, createDomainEvent({ eventType, eventVersion: 1, occurredAt: new Date().toISOString(), actor: { type: 'USER', id: principal.userId }, aggregate: { type: 'Lead', id: leadId }, organizationId, correlationId: context.correlationId, requestId: context.requestId, dataClassification: 'CONFIDENTIAL', purpose: 'crm-lead', payload }));
  }

  private async getForResponse(client: PrismaService | Prisma.TransactionClient, organizationId: string, leadId: string): Promise<unknown> {
    const lead = await client.lead.findFirst({ where: { id: leadId, organizationId, active: true }, select: this.select });
    if (!lead) throw new NotFoundException();
    return this.serialize(lead);
  }

  private async findCommand(tx: Prisma.TransactionClient, organizationId: string, actorUserId: string, operation: string, key: string, payloadHash: string): Promise<{ resourceId: string } | null> {
    const command = await tx.phase8IdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId, operation, key } }, select: { resourceId: true, payloadHash: true } });
    if (!command) return null;
    if (command.payloadHash !== payloadHash) throw new ConflictException('Idempotency-Key was already used with a different command');
    return command;
  }

  private async createCommand(tx: Prisma.TransactionClient, input: { organizationId: string; actorUserId: string; operation: string; key: string; payloadHash: string; resourceId: string }): Promise<void> {
    await tx.phase8IdempotencyKey.create({ data: { id: randomUUID(), resourceType: 'Lead', ...input } });
  }

  private async replay(principal: AuthPrincipal, organizationId: string, operation: string, key: string, payloadHash: string): Promise<unknown> {
    const command = await this.prisma.phase8IdempotencyKey.findUnique({ where: { organizationId_actorUserId_operation_key: { organizationId, actorUserId: principal.userId, operation, key } }, select: { resourceId: true, payloadHash: true } });
    if (!command || command.payloadHash !== payloadHash) throw new ConflictException('Idempotency-Key could not be replayed');
    return this.getForResponse(this.prisma, organizationId, command.resourceId);
  }

  private requireKey(value?: string): string {
    const key = value?.trim();
    if (!key || key.length < 16 || key.length > 200 || /[\r\n]/.test(value ?? '')) throw new BadRequestException('Idempotency-Key is required and invalid');
    return key;
  }

  private hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

  private isUnique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'; }

  private isAllowedTransition(current: LeadStatus, next: string): boolean {
    return (current === 'NEW' && (next === 'QUALIFIED' || next === 'DISMISSED')) || (current === 'QUALIFIED' && (next === 'CONVERTED' || next === 'DISMISSED'));
  }

  private readonly select = { id: true, organizationId: true, convertedOpportunityId: true, partyId: true, networkInquiryId: true, status: true, source: true, displayName: true, email: true, phone: true, notes: true, active: true, createdAt: true, updatedAt: true } as const;

  private serialize(lead: { id: string; organizationId: string; convertedOpportunityId: string | null; partyId: string | null; networkInquiryId: string | null; status: LeadStatus; source: string; displayName: string; email: string | null; phone: string | null; notes: string | null; active: boolean; createdAt: Date; updatedAt: Date }): unknown {
    return { ...lead, createdAt: lead.createdAt.toISOString(), updatedAt: lead.updatedAt.toISOString() };
  }

  private encodeCursor(cursor: LeadCursor): string { return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url'); }

  private decodeCursor(value: string): LeadCursor {
    try {
      const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as Partial<LeadCursor>;
      if (typeof parsed.createdAt !== 'string' || typeof parsed.id !== 'string' || Number.isNaN(Date.parse(parsed.createdAt))) throw new Error('invalid');
      return { createdAt: parsed.createdAt, id: parsed.id };
    } catch {
      throw new BadRequestException('Cursor is invalid');
    }
  }
}
