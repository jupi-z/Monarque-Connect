import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { generateKeyPair } from 'node:crypto';
import { promisify } from 'node:util';
import { exportPKCS8, exportSPKI } from 'jose';
import { Test } from '@nestjs/testing';
import { ValidationPipe, type INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { Response } from 'supertest';
import { AppModule } from '../../src/app.module.js';
import { PrismaService } from '../../src/database/prisma.service.js';
import { ProblemDetailsFilter } from '../../src/http/problem-details.filter.js';
import { seedReferenceData } from '../../prisma/seed.js';
import { expectHttpStatusWithDiagnostics } from '../setup/http-diagnostics.js';
import { authorizationSnapshot } from '../setup/authorization-snapshot.js';

const generateKeyPairAsync = promisify(generateKeyPair);

describe('CRM leads and opportunities', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ownerToken = '';
  let scopedToken = '';
  let otherToken = '';
  let organizationId = '';
  let primaryEstablishmentId = '';
  let secondaryEstablishmentId = '';

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_test';
    process.env.NODE_ENV = 'test';
    process.env.DATABASE_URL = connectionString;
    process.env.CORS_ORIGINS = '';
    process.env.JWT_ISSUER = 'monarque-connect-test';
    process.env.JWT_AUDIENCE = 'monarque-connect-api-test';
    process.env.JWT_KEY_ID = 'phase4-crm-test';
    process.env.JWT_PRIVATE_KEY_PEM = await exportPKCS8(privateKey);
    process.env.JWT_PUBLIC_KEY_PEM = await exportSPKI(publicKey);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    app.useGlobalFilters(new ProblemDetailsFilter());
    await app.init();
    prisma = app.get(PrismaService);
    await prisma.opportunity.deleteMany();
    await prisma.lead.deleteMany();
    await prisma.paymentRecord.deleteMany();
    await prisma.invoiceLine.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.salesOrderLine.deleteMany();
    await prisma.salesOrder.deleteMany();
    await prisma.quoteLine.deleteMany();
    await prisma.quote.deleteMany();
    await prisma.warehouse.deleteMany();
    await prisma.item.deleteMany();
    await prisma.businessParty.deleteMany();
    await prisma.auditEvent.deleteMany();
    await prisma.membershipEstablishmentScope.deleteMany();
    await prisma.invitationEstablishmentScope.deleteMany();
    await prisma.invitation.deleteMany();
    await prisma.membership.deleteMany();
    await prisma.establishment.deleteMany();
    await prisma.organization.deleteMany();
    await prisma.refreshSession.deleteMany();
    await prisma.user.deleteMany();
    await prisma.loginRateLimitBucket.deleteMany();
    await prisma.eventConsumerReceipt.deleteMany();
    await prisma.outboxEvent.deleteMany();
    await seedReferenceData(prisma);

    const ownerRegistration = await request(serverOf(app)).post('/api/v1/auth/register').send({ email: 'phase4-crm-owner@example.com', password: 'correct horse battery staple', firstName: 'CRM', lastName: 'Owner' }).expect(201);
    const ownerLogin = await request(serverOf(app)).post('/api/v1/auth/login').send({ identifier: bodyOf<{ email: string }>(ownerRegistration).email, password: 'correct horse battery staple' }).expect(200);
    ownerToken = bodyOf<{ accessToken: string }>(ownerLogin).accessToken;

    const organization = await request(serverOf(app)).post('/api/v1/organizations').set('Authorization', `Bearer ${ownerToken}`).send({ businessTypeCode: 'SERVICE_PROVIDER', name: 'Phase 4 CRM Tenant', handle: `phase4-crm-${Date.now()}`, defaultCurrency: 'EUR', establishmentName: 'Main office' }).expect(201);
    const createdOrganization = bodyOf<{ id: string; establishment: { id: string } }>(organization);
    organizationId = createdOrganization.id;
    primaryEstablishmentId = createdOrganization.establishment.id;
    const operationsVersion = await prisma.planVersion.findUniqueOrThrow({ where: { planCode_version: { planCode: 'OPERATIONS', version: 1 } } });
    await prisma.subscription.updateMany({ where: { organizationId }, data: { planVersionId: operationsVersion.id, startsAt: new Date('2020-01-01T00:00:00.000Z') } });
    const secondary = await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/establishments`).set('Authorization', `Bearer ${ownerToken}`).send({ code: 'SECOND', name: 'Secondary office', type: 'BRANCH' }).expect(201);
    secondaryEstablishmentId = bodyOf<{ id: string }>(secondary).id;

    const scopedRegistration = await request(serverOf(app)).post('/api/v1/auth/register').send({ email: 'phase4-crm-scoped@example.com', password: 'correct horse battery staple', firstName: 'CRM', lastName: 'Scoped' }).expect(201);
    const scopedLogin = await request(serverOf(app)).post('/api/v1/auth/login').send({ identifier: bodyOf<{ email: string }>(scopedRegistration).email, password: 'correct horse battery staple' }).expect(200);
    scopedToken = bodyOf<{ accessToken: string }>(scopedLogin).accessToken;
    const scopedUser = await prisma.user.findUniqueOrThrow({ where: { normalizedEmail: 'phase4-crm-scoped@example.com' } });
    const membershipId = crypto.randomUUID();
    await prisma.membership.create({ data: { id: membershipId, organizationId, userId: scopedUser.id, role: 'SALES', scopeMode: 'SELECTED_ESTABLISHMENTS' } });
    await prisma.membershipEstablishmentScope.create({ data: { membershipId, organizationId, establishmentId: primaryEstablishmentId } });

    const otherRegistration = await request(serverOf(app)).post('/api/v1/auth/register').send({ email: 'phase4-crm-other@example.com', password: 'correct horse battery staple', firstName: 'CRM', lastName: 'Other' }).expect(201);
    const otherLogin = await request(serverOf(app)).post('/api/v1/auth/login').send({ identifier: bodyOf<{ email: string }>(otherRegistration).email, password: 'correct horse battery staple' }).expect(200);
    otherToken = bodyOf<{ accessToken: string }>(otherLogin).accessToken;
    await request(serverOf(app)).post('/api/v1/organizations').set('Authorization', `Bearer ${otherToken}`).send({ businessTypeCode: 'SERVICE_PROVIDER', name: 'Other CRM Tenant', handle: `phase4-crm-other-${Date.now()}`, defaultCurrency: 'EUR', establishmentName: 'Other office' }).expect(201);
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  it('creates and lists a tenant lead with atomic audit and outbox records', async () => {
    const created = await expectCreated(request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: 'Acme prospect', email: 'contact@acme.example', notes: 'First contact' }), 'owner creates lead', prisma, organizationId);
    const lead = bodyOf<{ id: string; organizationId: string; status: string; source: string; active: boolean }>(created);
    expect(lead).toMatchObject({ organizationId, status: 'NEW', source: 'DIRECT', active: true });

    const listed = await request(serverOf(app)).get(`/api/v1/organizations/${organizationId}/leads?q=Acme`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<{ items: Array<{ id: string }> }>(listed).items).toEqual([expect.objectContaining({ id: lead.id })]);
    const detail = await request(serverOf(app)).get(`/api/v1/organizations/${organizationId}/leads/${lead.id}`).set('Authorization', `Bearer ${ownerToken}`).expect(200);
    expect(bodyOf<{ id: string; displayName: string }>(detail)).toMatchObject({ id: lead.id, displayName: 'Acme prospect' });
    await expect(prisma.auditEvent.findFirst({ where: { targetType: 'Lead', targetId: lead.id, action: 'LEAD_CREATED' } })).resolves.not.toBeNull();
    await expect(prisma.outboxEvent.findFirst({ where: { aggregateType: 'Lead', aggregateId: lead.id, eventType: 'crm.lead.created' } })).resolves.not.toBeNull();
  });

  it('requires a valid idempotency key and rejects blank prospect names', async () => {
    const existingLeads = await prisma.lead.count({ where: { organizationId } });
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).send({ displayName: 'Missing key' }).expect(400);
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', 'short').send({ displayName: 'Short key' }).expect(400);
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: '   ' }).expect(400);
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: 'Spoofed principal attempt', organizationId: crypto.randomUUID(), establishmentId: crypto.randomUUID(), productCode: 'ZAMUREK', actorType: 'PLATFORM', userId: crypto.randomUUID() }).expect(400);
    await expect(prisma.lead.count({ where: { organizationId } })).resolves.toBe(existingLeads);
  });

  it('replays a lead creation once and conflicts when a key is reused for another payload', async () => {
    const key = crypto.randomUUID();
    const route = `/api/v1/organizations/${organizationId}/leads`;
    const existingLeads = await prisma.lead.count({ where: { organizationId } });
    const first = await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ displayName: 'Retry safe prospect', email: ' Person@Example.com ' }).expect(201);
    const replay = await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ email: 'person@example.com', displayName: 'Retry safe prospect' }).expect(201);
    const leadId = bodyOf<{ id: string }>(first).id;
    expect(bodyOf<{ id: string }>(replay).id).toBe(leadId);
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ displayName: 'Different prospect' }).expect(409);
    await prisma.organizationModuleActivation.upsert({ where: { organizationId_productCode_moduleCode: { productCode: 'MONARQUE_CONNECT', organizationId, moduleCode: 'CRM' } }, update: { enabled: false }, create: { id: crypto.randomUUID(), organizationId, moduleCode: 'CRM', enabled: false } });
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ displayName: 'Retry safe prospect', email: 'person@example.com' }).expect(403);
    await prisma.organizationModuleActivation.upsert({ where: { organizationId_productCode_moduleCode: { productCode: 'MONARQUE_CONNECT', organizationId, moduleCode: 'CRM' } }, update: { enabled: true }, create: { id: crypto.randomUUID(), organizationId, moduleCode: 'CRM', enabled: true } });
    await expect(prisma.lead.count({ where: { organizationId } })).resolves.toBe(existingLeads + 1);
    await expect(prisma.auditEvent.count({ where: { organizationId, targetType: 'Lead', targetId: leadId, action: 'LEAD_CREATED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'Lead', aggregateId: leadId, eventType: 'crm.lead.created' } })).resolves.toBe(1);
  });

  it('creates only one lead for concurrent requests with the same idempotency key', async () => {
    const route = `/api/v1/organizations/${organizationId}/leads`;
    const key = crypto.randomUUID();
    const existingLeads = await prisma.lead.count({ where: { organizationId } });
    const responses = await Promise.all([
      request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ displayName: 'Concurrent prospect' }),
      request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ displayName: 'Concurrent prospect' }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    expect(bodyOf<{ id: string }>(responses[0])).toMatchObject({ id: bodyOf<{ id: string }>(responses[1]).id });
    const id = bodyOf<{ id: string }>(responses[0]).id;
    await expect(prisma.lead.count({ where: { organizationId } })).resolves.toBe(existingLeads + 1);
    await expect(prisma.auditEvent.count({ where: { organizationId, targetType: 'Lead', targetId: id, action: 'LEAD_CREATED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'Lead', aggregateId: id, eventType: 'crm.lead.created' } })).resolves.toBe(1);
  });

  it('keeps leads tenant isolated and blocks CRM when the module is disabled', async () => {
    const foreignLead = await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: 'Cross-tenant IDOR fixture' }).expect(201);
    const foreignLeadId = bodyOf<{ id: string }>(foreignLead).id;
    await request(serverOf(app)).get(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${otherToken}`).expect(403);
    await request(serverOf(app)).get(`/api/v1/organizations/${organizationId}/leads/${foreignLeadId}`).set('Authorization', `Bearer ${otherToken}`).expect(403);
    await prisma.organizationModuleActivation.upsert({ where: { organizationId_productCode_moduleCode: { productCode: 'MONARQUE_CONNECT', organizationId, moduleCode: 'CRM' } }, update: { enabled: false }, create: { id: crypto.randomUUID(), organizationId, moduleCode: 'CRM', enabled: false } });
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).send({ displayName: 'Blocked lead' }).expect(403);
    await prisma.organizationModuleActivation.update({ where: { organizationId_productCode_moduleCode: { productCode: 'MONARQUE_CONNECT', organizationId, moduleCode: 'CRM' } }, data: { enabled: true } });
  });

  it('enforces establishment scope when creating and listing opportunities', async () => {
    const allowed = await expectCreated(request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/opportunities`).set('Authorization', `Bearer ${scopedToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ establishmentId: primaryEstablishmentId, name: 'Primary opportunity', expectedValue: '12500.50', currency: 'EUR' }), 'scoped user creates opportunity', prisma, organizationId);
    const opportunity = bodyOf<{ id: string; organizationId: string; establishmentId: string; status: string; source: string }>(allowed);
    expect(opportunity).toMatchObject({ organizationId, establishmentId: primaryEstablishmentId, status: 'OPEN', source: 'DIRECT' });
    const listed = await request(serverOf(app)).get(`/api/v1/organizations/${organizationId}/opportunities?establishmentId=${primaryEstablishmentId}`).set('Authorization', `Bearer ${scopedToken}`).expect(200);
    expect(bodyOf<{ items: Array<{ id: string }> }>(listed).items).toEqual(expect.arrayContaining([expect.objectContaining({ id: opportunity.id })]));
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/opportunities`).set('Authorization', `Bearer ${scopedToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ establishmentId: secondaryEstablishmentId, name: 'Blocked opportunity' }).expect(403);
    await request(serverOf(app)).get(`/api/v1/organizations/${organizationId}/opportunities?establishmentId=${secondaryEstablishmentId}`).set('Authorization', `Bearer ${scopedToken}`).expect(403);
    await expect(prisma.auditEvent.findFirst({ where: { targetType: 'Opportunity', targetId: opportunity.id, action: 'OPPORTUNITY_CREATED', establishmentId: primaryEstablishmentId } })).resolves.not.toBeNull();
    await expect(prisma.outboxEvent.findFirst({ where: { aggregateType: 'Opportunity', aggregateId: opportunity.id, eventType: 'crm.opportunity.created', establishmentId: primaryEstablishmentId } })).resolves.not.toBeNull();
  });

  it('replays opportunity creation and status commands without duplicating effects', async () => {
    const route = `/api/v1/organizations/${organizationId}/opportunities`;
    const key = crypto.randomUUID();
    const input = { establishmentId: primaryEstablishmentId, name: 'Retry safe opportunity', expectedValue: '10.00', currency: 'EUR' };
    const first = await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send(input).expect(201);
    const replay = await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ ...input, name: ' Retry safe opportunity ' }).expect(201);
    const opportunityId = bodyOf<{ id: string }>(first).id;
    expect(bodyOf<{ id: string }>(replay).id).toBe(opportunityId);
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ ...input, name: 'Different opportunity' }).expect(409);

    const transitionRoute = `/api/v1/organizations/${organizationId}/opportunities/${opportunityId}/status`;
    const transitionKey = crypto.randomUUID();
    const transitioned = await request(serverOf(app)).post(transitionRoute).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', transitionKey).send({ status: 'WON' }).expect(200);
    const transitionReplay = await request(serverOf(app)).post(transitionRoute).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', transitionKey).send({ status: 'WON' }).expect(200);
    expect(bodyOf<{ id: string; status: string }>(transitioned)).toMatchObject({ id: opportunityId, status: 'WON' });
    expect(bodyOf<{ id: string; status: string }>(transitionReplay)).toMatchObject({ id: opportunityId, status: 'WON' });
    await request(serverOf(app)).post(transitionRoute).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', transitionKey).send({ status: 'LOST' }).expect(409);
    await expect(prisma.auditEvent.count({ where: { targetType: 'Opportunity', targetId: opportunityId, action: 'OPPORTUNITY_CREATED' } })).resolves.toBe(1);
    await expect(prisma.auditEvent.count({ where: { targetType: 'Opportunity', targetId: opportunityId, action: 'OPPORTUNITY_STATUS_CHANGED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { aggregateType: 'Opportunity', aggregateId: opportunityId, eventType: 'crm.opportunity.created' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { aggregateType: 'Opportunity', aggregateId: opportunityId, eventType: 'crm.opportunity.status_changed' } })).resolves.toBe(1);
  });

  it('creates only one opportunity for concurrent requests with the same idempotency key', async () => {
    const route = `/api/v1/organizations/${organizationId}/opportunities`;
    const key = crypto.randomUUID();
    const existing = await prisma.opportunity.count({ where: { organizationId } });
    const input = { establishmentId: primaryEstablishmentId, name: 'Concurrent opportunity' };
    const responses = await Promise.all([
      request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send(input),
      request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send(input),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const firstId = bodyOf<{ id: string }>(responses[0]).id;
    expect(bodyOf<{ id: string }>(responses[1]).id).toBe(firstId);
    await expect(prisma.opportunity.count({ where: { organizationId } })).resolves.toBe(existing + 1);
    await expect(prisma.auditEvent.count({ where: { organizationId, targetType: 'Opportunity', targetId: firstId, action: 'OPPORTUNITY_CREATED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'Opportunity', aggregateId: firstId, eventType: 'crm.opportunity.created' } })).resolves.toBe(1);
  });

  it('validates lead transitions and makes retries idempotent', async () => {
    const created = await expectCreated(request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: 'Qualified prospect' }), 'owner creates transition lead', prisma, organizationId);
    const leadId = bodyOf<{ id: string }>(created).id;
    const transitionRoute = `/api/v1/organizations/${organizationId}/leads/${leadId}/status`;
    const transitionKey = crypto.randomUUID();
    await request(serverOf(app)).post(transitionRoute).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', transitionKey).send({ status: 'QUALIFIED' }).expect(200);
    const repeated = await request(serverOf(app)).post(transitionRoute).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', transitionKey).send({ status: 'QUALIFIED' }).expect(200);
    expect(bodyOf<{ status: string }>(repeated).status).toBe('QUALIFIED');
    await request(serverOf(app)).post(transitionRoute).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ status: 'NEW' }).expect(400);
    await request(serverOf(app)).post(transitionRoute).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', transitionKey).send({ status: 'DISMISSED' }).expect(409);
    await expect(prisma.auditEvent.count({ where: { targetType: 'Lead', targetId: leadId, action: 'LEAD_STATUS_CHANGED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { aggregateType: 'Lead', aggregateId: leadId, eventType: 'crm.lead.status_changed' } })).resolves.toBe(1);
  });

  it('atomically converts a qualified lead to one linked opportunity and replays the exact result', async () => {
    const created = await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: 'Atelier à convertir' }).expect(201);
    const leadId = bodyOf<{ id: string }>(created).id;
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads/${leadId}/status`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ status: 'QUALIFIED' }).expect(200);
    const route = `/api/v1/organizations/${organizationId}/leads/${leadId}/convert-to-opportunity`;
    const key = crypto.randomUUID();
    const payload = { establishmentId: primaryEstablishmentId, name: 'Atelier — nouvelle opportunité' };
    const initialOpportunityCount = await prisma.opportunity.count({ where: { organizationId } });
    const first = await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send(payload).expect(201);
    const result = bodyOf<{ lead: { id: string; status: string; convertedOpportunityId: string }; opportunity: { id: string; organizationId: string; establishmentId: string; status: string; name: string } }>(first);
    expect(result.lead).toMatchObject({ id: leadId, status: 'CONVERTED', convertedOpportunityId: result.opportunity.id });
    expect(result.opportunity).toMatchObject({ organizationId, establishmentId: primaryEstablishmentId, status: 'OPEN', name: payload.name });
    const replay = await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send(payload).expect(201);
    expect(bodyOf<typeof result>(replay)).toMatchObject({ lead: { id: leadId, convertedOpportunityId: result.opportunity.id }, opportunity: { id: result.opportunity.id } });
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', key).send({ ...payload, name: 'Autre demande' }).expect(409);
    const sameConversionNewKey = await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send(payload).expect(201);
    expect(bodyOf<typeof result>(sameConversionNewKey).opportunity.id).toBe(result.opportunity.id);
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ establishmentId: secondaryEstablishmentId, name: payload.name }).expect(409);
    await expect(prisma.opportunity.count({ where: { organizationId } })).resolves.toBe(initialOpportunityCount + 1);
    await expect(prisma.lead.count({ where: { id: leadId, organizationId, status: 'CONVERTED', convertedOpportunityId: result.opportunity.id } })).resolves.toBe(1);
    await expect(prisma.auditEvent.count({ where: { organizationId, action: 'LEAD_STATUS_CHANGED', targetType: 'Lead', targetId: leadId } })).resolves.toBe(2);
    await expect(prisma.auditEvent.count({ where: { organizationId, action: 'OPPORTUNITY_CREATED', targetType: 'Opportunity', targetId: result.opportunity.id } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'Lead', aggregateId: leadId, eventType: 'crm.lead.status_changed' } })).resolves.toBe(2);
    await expect(prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'Opportunity', aggregateId: result.opportunity.id, eventType: 'crm.opportunity.created' } })).resolves.toBe(1);
  });

  it('rejects unqualified and out-of-scope lead conversions without partial writes', async () => {
    const created = await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: 'Lead non qualifié' }).expect(201);
    const leadId = bodyOf<{ id: string }>(created).id;
    const route = `/api/v1/organizations/${organizationId}/leads/${leadId}/convert-to-opportunity`;
    const before = await prisma.opportunity.count({ where: { organizationId } });
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ establishmentId: primaryEstablishmentId, name: '   ' }).expect(400);
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ establishmentId: primaryEstablishmentId }).expect(409);
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads/${leadId}/status`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ status: 'QUALIFIED' }).expect(200);
    await request(serverOf(app)).post(route).set('Authorization', `Bearer ${scopedToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ establishmentId: secondaryEstablishmentId }).expect(403);
    await expect(prisma.opportunity.count({ where: { organizationId } })).resolves.toBe(before);
    await expect(prisma.lead.findFirst({ where: { id: leadId, organizationId }, select: { status: true, convertedOpportunityId: true } })).resolves.toMatchObject({ status: 'QUALIFIED', convertedOpportunityId: null });
  });

  it('serializes concurrent conversions of one lead without duplicate opportunities or events', async () => {
    const created = await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ displayName: 'Lead concurrent' }).expect(201);
    const leadId = bodyOf<{ id: string }>(created).id;
    await request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/leads/${leadId}/status`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ status: 'QUALIFIED' }).expect(200);
    const route = `/api/v1/organizations/${organizationId}/leads/${leadId}/convert-to-opportunity`;
    const payload = { establishmentId: primaryEstablishmentId };
    const responses = await Promise.all([
      request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send(payload),
      request(serverOf(app)).post(route).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send(payload),
    ]);
    expect(responses.map((response) => response.status)).toEqual([201, 201]);
    const first = bodyOf<{ opportunity: { id: string } }>(responses[0]);
    const second = bodyOf<{ opportunity: { id: string } }>(responses[1]);
    expect(second.opportunity.id).toBe(first.opportunity.id);
    await expect(prisma.opportunity.count({ where: { organizationId, id: first.opportunity.id } })).resolves.toBe(1);
    await expect(prisma.auditEvent.count({ where: { organizationId, action: 'OPPORTUNITY_CREATED', targetType: 'Opportunity', targetId: first.opportunity.id } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId, aggregateType: 'Lead', aggregateId: leadId, eventType: 'crm.lead.status_changed' } })).resolves.toBe(2);
  });

  it('allows only one effective concurrent opportunity transition', async () => {
    const created = await expectCreated(request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/opportunities`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ establishmentId: primaryEstablishmentId, name: 'Race opportunity' }), 'owner creates race opportunity', prisma, organizationId);
    const opportunityId = bodyOf<{ id: string }>(created).id;
    const responses = await Promise.all([
      request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/opportunities/${opportunityId}/status`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ status: 'WON' }),
      request(serverOf(app)).post(`/api/v1/organizations/${organizationId}/opportunities/${opportunityId}/status`).set('Authorization', `Bearer ${ownerToken}`).set('Idempotency-Key', crypto.randomUUID()).send({ status: 'LOST' }),
    ]);
    expect(responses.map((response) => response.status).sort((a, b) => a - b)).toEqual([200, 409]);
    await expect(prisma.auditEvent.count({ where: { targetType: 'Opportunity', targetId: opportunityId, action: 'OPPORTUNITY_STATUS_CHANGED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { aggregateType: 'Opportunity', aggregateId: opportunityId, eventType: 'crm.opportunity.status_changed' } })).resolves.toBe(1);
  });
});

function bodyOf<T>(response: Response): T {
  return response.body as T;
}

function serverOf(application: INestApplication): Parameters<typeof request>[0] {
  const server: unknown = application.getHttpServer();
  return server as Parameters<typeof request>[0];
}

async function expectCreated(response: PromiseLike<Response>, operation: string, prisma: PrismaService, organizationId: string): Promise<Response> {
  const received = await response;
  return expectHttpStatusWithDiagnostics(received, 201, 'CRM integration', operation, () => authorizationSnapshot(prisma, organizationId));
}
