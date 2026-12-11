import { createHash, randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { Prisma, type LeadStatus } from "@prisma/client";
import { PrismaService } from "../database/prisma.service.js";
import { createDomainEvent } from "../events/domain-event.factory.js";
import {
  createRequestContext,
  currentEventContext,
} from "../events/event-context.js";
import { PrismaOutboxWriter } from "../events/prisma-outbox.writer.js";
import type { AuthPrincipal } from "../auth/auth.types.js";
import { AuthorizationService } from "../tenancy/authorization.service.js";
import type { ConvertLeadToOpportunityDto } from "./lead.dto.js";

type LeadRecord = {
  id: string;
  organizationId: string;
  convertedOpportunityId: string | null;
  partyId: string | null;
  networkInquiryId: string | null;
  status: LeadStatus;
  source: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};
type OpportunityRecord = {
  id: string;
  organizationId: string;
  establishmentId: string;
  partyId: string | null;
  networkInquiryId: string | null;
  status: "OPEN" | "WON" | "LOST" | "CANCELLED";
  source: string;
  name: string;
  expectedValue: Prisma.Decimal | null;
  currency: string | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
};

@Injectable()
export class LeadConversionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly outbox: PrismaOutboxWriter,
  ) {}

  async convert(
    principal: AuthPrincipal,
    organizationId: string,
    leadId: string,
    input: ConvertLeadToOpportunityDto,
    rawKey?: string,
  ): Promise<unknown> {
    const context = await this.authorization.requireModule(
      principal,
      organizationId,
      "CRM",
      "crm:write",
    );
    await this.authorization.assertEstablishment(
      context,
      input.establishmentId,
    );
    const key = this.requireKey(rawKey);
    const name = input.name?.trim();
    const payloadHash = this.hash({
      operation: "CRM_LEAD_CONVERT_TO_OPPORTUNITY",
      leadId,
      establishmentId: input.establishmentId,
      name: name ?? null,
    });
    const eventContext = currentEventContext();
    const event = eventContext?.requestId
      ? {
          requestId: eventContext.requestId,
          correlationId: eventContext.correlationId,
        }
      : createRequestContext();

    try {
      return await this.prisma.$transaction(async (tx) => {
        const transactionContext =
          await this.authorization.requireModuleInTransaction(
            tx,
            principal,
            organizationId,
            "CRM",
            "crm:write",
          );
        await this.authorization.assertEstablishmentInTransaction(
          tx,
          transactionContext,
          input.establishmentId,
        );
        const replay = await this.findCommand(
          tx,
          organizationId,
          principal.userId,
          key,
          payloadHash,
        );
        if (replay)
          return this.getConversionResponse(
            tx,
            organizationId,
            replay.resourceId,
          );

        const locked = await tx.$queryRaw<Array<{ id: string }>>(
          Prisma.sql`SELECT id FROM "leads" WHERE id = ${leadId}::uuid AND organization_id = ${organizationId}::uuid FOR UPDATE`,
        );
        if (locked.length !== 1) throw new NotFoundException();
        const lead = await tx.lead.findFirst({
          where: { id: leadId, organizationId, active: true },
          select: this.leadSelect,
        });
        if (!lead) throw new NotFoundException();

        if (lead.convertedOpportunityId) {
          const opportunity = await tx.opportunity.findFirst({
            where: { id: lead.convertedOpportunityId, organizationId },
            select: this.opportunitySelect,
          });
          if (!opportunity)
            throw new ConflictException("Lead conversion link is inconsistent");
          if (
            opportunity.establishmentId !== input.establishmentId ||
            opportunity.name !== (name ?? lead.displayName)
          ) {
            throw new ConflictException(
              "Lead is already converted with different opportunity details",
            );
          }
          await this.createCommand(
            tx,
            organizationId,
            principal.userId,
            key,
            payloadHash,
            leadId,
            opportunity.establishmentId,
          );
          return this.serializeConversion(lead, opportunity);
        }
        if (lead.status !== "QUALIFIED" && lead.status !== "CONVERTED") {
          throw new ConflictException(
            "Only a qualified lead can be converted to an opportunity",
          );
        }
        if (lead.partyId) {
          const party = await tx.businessParty.findFirst({
            where: { id: lead.partyId, organizationId, active: true },
            select: { id: true },
          });
          if (!party)
            throw new ConflictException(
              "Lead party is no longer active in this organization",
            );
        }

        const opportunityId = randomUUID();
        const opportunity = await tx.opportunity.create({
          data: {
            id: opportunityId,
            organizationId,
            establishmentId: input.establishmentId,
            ...(lead.partyId ? { partyId: lead.partyId } : {}),
            source: lead.source,
            name: name ?? lead.displayName,
          },
          select: this.opportunitySelect,
        });
        const changed = await tx.lead.updateMany({
          where: {
            id: leadId,
            organizationId,
            status: lead.status,
            convertedOpportunityId: null,
            active: true,
          },
          data: { status: "CONVERTED", convertedOpportunityId: opportunity.id },
        });
        if (changed.count !== 1)
          throw new ConflictException("Lead was changed concurrently");
        const convertedLead = await tx.lead.findFirstOrThrow({
          where: { id: leadId, organizationId },
          select: this.leadSelect,
        });
        await this.createCommand(
          tx,
          organizationId,
          principal.userId,
          key,
          payloadHash,
          leadId,
          opportunity.establishmentId,
        );
        await this.recordLeadMutation(
          tx,
          principal,
          organizationId,
          leadId,
          event,
          {
            previousStatus: lead.status,
            status: "CONVERTED",
            opportunityId: opportunity.id,
          },
        );
        await this.recordOpportunityMutation(
          tx,
          principal,
          organizationId,
          opportunity.establishmentId,
          opportunity.id,
          event,
          { status: opportunity.status, source: opportunity.source, leadId },
        );
        return this.serializeConversion(convertedLead, opportunity);
      });
    } catch (error) {
      if (this.isUnique(error))
        return this.replay(principal, organizationId, key, payloadHash);
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
      )
        throw new ConflictException(
          "Conversion references an invalid organization resource",
        );
      throw error;
    }
  }

  private async findCommand(
    tx: Prisma.TransactionClient,
    organizationId: string,
    actorUserId: string,
    key: string,
    payloadHash: string,
  ): Promise<{ resourceId: string } | null> {
    const command = await tx.phase8IdempotencyKey.findUnique({
      where: {
        organizationId_actorUserId_operation_key: {
          organizationId,
          actorUserId,
          operation: "CRM_LEAD_CONVERT_TO_OPPORTUNITY",
          key,
        },
      },
      select: { resourceId: true, payloadHash: true },
    });
    if (!command) return null;
    if (command.payloadHash !== payloadHash)
      throw new ConflictException(
        "Idempotency-Key was already used with a different command",
      );
    return command;
  }

  private async createCommand(
    tx: Prisma.TransactionClient,
    organizationId: string,
    actorUserId: string,
    key: string,
    payloadHash: string,
    leadId: string,
    establishmentId: string,
  ): Promise<void> {
    await tx.phase8IdempotencyKey.create({
      data: {
        id: randomUUID(),
        organizationId,
        actorUserId,
        operation: "CRM_LEAD_CONVERT_TO_OPPORTUNITY",
        key,
        payloadHash,
        resourceType: "LeadOpportunityConversion",
        resourceId: leadId,
        establishmentId,
      },
    });
  }

  private async replay(
    principal: AuthPrincipal,
    organizationId: string,
    key: string,
    payloadHash: string,
  ): Promise<unknown> {
    const command = await this.prisma.phase8IdempotencyKey.findUnique({
      where: {
        organizationId_actorUserId_operation_key: {
          organizationId,
          actorUserId: principal.userId,
          operation: "CRM_LEAD_CONVERT_TO_OPPORTUNITY",
          key,
        },
      },
      select: { resourceId: true, payloadHash: true },
    });
    if (!command || command.payloadHash !== payloadHash)
      throw new ConflictException("Idempotency-Key could not be replayed");
    return this.getConversionResponse(
      this.prisma,
      organizationId,
      command.resourceId,
    );
  }

  private async getConversionResponse(
    client: PrismaService | Prisma.TransactionClient,
    organizationId: string,
    leadId: string,
  ): Promise<unknown> {
    const lead = await client.lead.findFirst({
      where: { id: leadId, organizationId, active: true },
      select: this.leadSelect,
    });
    if (!lead?.convertedOpportunityId) throw new NotFoundException();
    const opportunity = await client.opportunity.findFirst({
      where: { id: lead.convertedOpportunityId, organizationId },
      select: this.opportunitySelect,
    });
    if (!opportunity) throw new NotFoundException();
    return this.serializeConversion(lead, opportunity);
  }

  private async recordLeadMutation(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    organizationId: string,
    leadId: string,
    context: { requestId: string; correlationId: string },
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        id: randomUUID(),
        action: "LEAD_STATUS_CHANGED",
        actorUserId: principal.userId,
        organizationId,
        targetType: "Lead",
        targetId: leadId,
        requestId: context.requestId,
        correlationId: context.correlationId,
        metadataJson: payload as Prisma.InputJsonValue,
      },
    });
    await this.outbox.enqueue(
      tx,
      createDomainEvent({
        eventType: "crm.lead.status_changed",
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        actor: { type: "USER", id: principal.userId },
        aggregate: { type: "Lead", id: leadId },
        organizationId,
        correlationId: context.correlationId,
        requestId: context.requestId,
        dataClassification: "CONFIDENTIAL",
        purpose: "crm-lead",
        payload,
      }),
    );
  }

  private async recordOpportunityMutation(
    tx: Prisma.TransactionClient,
    principal: AuthPrincipal,
    organizationId: string,
    establishmentId: string,
    opportunityId: string,
    context: { requestId: string; correlationId: string },
    payload: Record<string, unknown>,
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        id: randomUUID(),
        action: "OPPORTUNITY_CREATED",
        actorUserId: principal.userId,
        organizationId,
        establishmentId,
        targetType: "Opportunity",
        targetId: opportunityId,
        requestId: context.requestId,
        correlationId: context.correlationId,
        metadataJson: payload as Prisma.InputJsonValue,
      },
    });
    await this.outbox.enqueue(
      tx,
      createDomainEvent({
        eventType: "crm.opportunity.created",
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        actor: { type: "USER", id: principal.userId },
        aggregate: { type: "Opportunity", id: opportunityId },
        organizationId,
        establishmentId,
        correlationId: context.correlationId,
        requestId: context.requestId,
        dataClassification: "CONFIDENTIAL",
        purpose: "crm-opportunity",
        payload,
      }),
    );
  }

  private serializeConversion(
    lead: LeadRecord,
    opportunity: OpportunityRecord,
  ): unknown {
    return {
      lead: {
        ...lead,
        createdAt: lead.createdAt.toISOString(),
        updatedAt: lead.updatedAt.toISOString(),
      },
      opportunity: {
        ...opportunity,
        expectedValue: opportunity.expectedValue?.toString() ?? null,
        createdAt: opportunity.createdAt.toISOString(),
        updatedAt: opportunity.updatedAt.toISOString(),
      },
    };
  }

  private requireKey(value?: string): string {
    const key = value?.trim();
    if (
      !key ||
      key.length < 16 ||
      key.length > 200 ||
      /[\r\n]/.test(value ?? "")
    )
      throw new BadRequestException("Idempotency-Key is required and invalid");
    return key;
  }

  private hash(value: unknown): string {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
  }
  private isUnique(error: unknown): boolean {
    return (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    );
  }

  private readonly leadSelect = {
    id: true,
    organizationId: true,
    convertedOpportunityId: true,
    partyId: true,
    networkInquiryId: true,
    status: true,
    source: true,
    displayName: true,
    email: true,
    phone: true,
    notes: true,
    active: true,
    createdAt: true,
    updatedAt: true,
  } as const;
  private readonly opportunitySelect = {
    id: true,
    organizationId: true,
    establishmentId: true,
    partyId: true,
    networkInquiryId: true,
    status: true,
    source: true,
    name: true,
    expectedValue: true,
    currency: true,
    active: true,
    createdAt: true,
    updatedAt: true,
  } as const;
}
