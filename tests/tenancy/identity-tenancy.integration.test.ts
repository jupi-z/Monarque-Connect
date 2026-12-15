import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { generateKeyPair } from 'node:crypto';
import { promisify } from 'node:util';
import { exportPKCS8, exportSPKI } from 'jose';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../../src/auth/auth.service.js';
import { PasswordService } from '../../src/auth/password.service.js';
import { TokenService } from '../../src/auth/token.service.js';
import { LoginRateLimiter } from '../../src/auth/login-rate-limiter.service.js';
import { PrismaOutboxWriter } from '../../src/events/prisma-outbox.writer.js';
import { OrganizationService } from '../../src/tenancy/organization.service.js';
import { EffectiveEntitlementsService } from '../../src/entitlements/effective-entitlements.service.js';
import { SubscriptionService } from '../../src/entitlements/subscription.service.js';
import { QuotaService } from '../../src/entitlements/quota.service.js';
import { AuthorizationService } from '../../src/tenancy/authorization.service.js';
import { InvitationService } from '../../src/tenancy/invitation.service.js';
import { seedReferenceData } from '../../prisma/seed.js';
import { createTestPool } from '../events/test-database.js';

const generateKeyPairAsync = promisify(generateKeyPair);

describe('Identity and tenancy integration', () => {
  const connectionString = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/monarque_connect_test';
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const outbox = new PrismaOutboxWriter();
  let auth: AuthService;
  let organizations: OrganizationService;
  let authorization: AuthorizationService;
  let ownerId = '';
  let secondUserId = '';
  let invitations: InvitationService;
  let quotas: QuotaService;

  beforeAll(async () => {
    const { privateKey, publicKey } = await generateKeyPairAsync('rsa', { modulusLength: 2048 });
    const config = new ConfigService({
      JWT_ISSUER: 'monarque-connect-test', JWT_AUDIENCE: 'monarque-connect-api-test', JWT_KEY_ID: 'test-key-1',
      JWT_PRIVATE_KEY_PEM: await exportPKCS8(privateKey), JWT_PUBLIC_KEY_PEM: await exportSPKI(publicKey),
    });
    const password = new PasswordService();
    const token = new TokenService(config);
    const prismaService = prisma as never;
    const subscriptions = new SubscriptionService(prismaService, outbox);
    const entitlements = new EffectiveEntitlementsService(prismaService, subscriptions);
    authorization = new AuthorizationService(prismaService, entitlements);
    auth = new AuthService(prismaService, password, token, outbox, new LoginRateLimiter(prismaService));
    quotas = new QuotaService(prismaService, subscriptions, outbox);
    organizations = new OrganizationService(prismaService, authorization, outbox, entitlements, quotas, subscriptions);
    invitations = new InvitationService(prismaService, authorization, outbox, quotas);
    await prisma.$connect();
  });

  beforeEach(async () => {
    const pool = createTestPool();
    await pool.query('TRUNCATE TABLE audit_events, owner_transfer_requests, membership_establishment_scopes, invitations, memberships, establishments, organizations, business_types, refresh_sessions, users, event_consumer_receipts, outbox_events RESTART IDENTITY CASCADE');
    await pool.end();
    await prisma.businessType.create({ data: { code: 'COMMERCE_DISTRIBUTION', name: 'Commerce & distribution', sortOrder: 10 } });
    await seedReferenceData(prisma);
  });

  afterAll(async () => prisma.$disconnect());

  it('maps only CATALOG as a ZAMUREK commercial module and allows it by explicit override without subscription', async () => {
    const productModules = await prisma.productModule.findMany({
      where: { productCode: 'ZAMUREK' },
      include: { module: { select: { code: true, isCore: true } } },
      orderBy: { moduleCode: 'asc' },
    });
    expect(productModules.filter(({ module }) => module.isCore).map(({ module }) => module.code)).toEqual([
      'AUTH', 'DATA_PORTABILITY', 'ESTABLISHMENTS', 'MEMBERSHIPS', 'ORGANIZATION', 'PLATFORM_SECURITY',
    ]);
    expect(productModules.filter(({ module }) => !module.isCore).map(({ module }) => module.code)).toEqual(['CATALOG']);

    const owner = await auth.register({ email: 'zamurek-catalog-owner@example.com', password: 'correct horse battery staple', firstName: 'Zamurek', lastName: 'Owner' });
    const created = await organizations.create({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000021' }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'ZAMUREK catalog tenant', handle: 'zamurek-catalog-tenant', defaultCurrency: 'USD', establishmentName: 'Head office',
    }) as { id: string };
    await prisma.organizationEntitlement.create({ data: {
      id: crypto.randomUUID(), organizationId: created.id, productCode: 'ZAMUREK', moduleCode: 'CATALOG', effect: 'ALLOW',
      startsAt: new Date(Date.now() - 1_000), reason: 'ZAMUREK storefront synthetic entitlement', createdByActor: 'PLATFORM:test',
    } });

    const principal = { userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000021' };
    await expect(authorization.requireModuleForProduct(principal, created.id, 'ZAMUREK', 'CATALOG', 'catalog:write')).resolves.toMatchObject({ productCode: 'ZAMUREK', organizationId: created.id });
    await expect(authorization.requireModuleForProduct(principal, created.id, 'ZAMUREK', 'SALES', 'catalog:write')).rejects.toThrow();
    await expect(prisma.subscription.findFirst({ where: { organizationId: created.id, productCode: 'ZAMUREK' } })).resolves.toBeNull();
  });

  it('registers, logs in, rotates refresh sessions, and returns the current user', async () => {
    const registered = await auth.register({ email: 'owner@example.com', password: 'correct horse battery staple', firstName: 'Owner', lastName: 'One' });
    ownerId = registered.id;
    const tokens = await auth.login({ identifier: 'OWNER@EXAMPLE.COM', password: 'correct horse battery staple' });
    const rotated = await auth.refresh({ refreshToken: tokens.refreshToken });
    await expect(auth.me({ userId: ownerId, sessionId: rotated.sessionId })).resolves.toMatchObject({ email: 'owner@example.com' });
    await expect(auth.refresh({ refreshToken: tokens.refreshToken })).rejects.toThrow();
    await expect(prisma.refreshSession.count({ where: { userId: ownerId, familyId: { in: (await prisma.refreshSession.findMany({ where: { userId: ownerId }, select: { familyId: true } })).map((session) => session.familyId) }, revokedAt: { not: null } } })).resolves.toBe(2);
    await expect(prisma.auditEvent.count({ where: { actorUserId: ownerId, action: 'SESSION_REPLAY_REVOKED' } })).resolves.toBe(1);
  });

  it('serializes concurrent reuse of the same refresh token and revokes its family', async () => {
    const registered = await auth.register({ email: 'refresh-race@example.com', password: 'correct horse battery staple', firstName: 'Refresh', lastName: 'Race' });
    ownerId = registered.id;
    const tokens = await auth.login({ identifier: 'refresh-race@example.com', password: 'correct horse battery staple' });

    const attempts = await Promise.allSettled([
      auth.refresh({ refreshToken: tokens.refreshToken }),
      auth.refresh({ refreshToken: tokens.refreshToken }),
    ]);
    expect(attempts.filter((attempt) => attempt.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.filter((attempt) => attempt.status === 'rejected')).toHaveLength(1);

    const sessions = await prisma.refreshSession.findMany({ where: { userId: ownerId }, orderBy: { createdAt: 'asc' } });
    expect(sessions).toHaveLength(2);
    expect(sessions.every(({ revokedAt }) => revokedAt instanceof Date)).toBe(true);
    expect(sessions.filter(({ replacedById }) => replacedById !== null)).toHaveLength(1);
    await expect(prisma.auditEvent.count({ where: { actorUserId: ownerId, action: 'SESSION_REFRESHED' } })).resolves.toBe(1);
    await expect(prisma.auditEvent.count({ where: { actorUserId: ownerId, action: 'SESSION_REPLAY_REVOKED' } })).resolves.toBe(1);
  });

  it('creates the primary establishment atomically and denies another tenant', async () => {
    const owner = await auth.register({ email: 'owner2@example.com', password: 'correct horse battery staple', firstName: 'Owner', lastName: 'Two' });
    const second = await auth.register({ email: 'other@example.com', password: 'correct horse battery staple', firstName: 'Other', lastName: 'User' });
    ownerId = owner.id;
    secondUserId = second.id;
    const created = await organizations.create({ userId: ownerId, sessionId: '00000000-0000-0000-0000-000000000001' }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Tenant A', handle: 'tenant-a', defaultCurrency: 'EUR', establishmentName: 'Head office',
    }) as { id: string; establishment: { isPrimary: boolean } };
    expect(created.establishment.isPrimary).toBe(true);
    const [organization, subscription] = await Promise.all([
      prisma.organization.findUniqueOrThrow({ where: { id: created.id }, select: { createdAt: true } }),
      prisma.subscription.findFirstOrThrow({ where: { organizationId: created.id }, select: { startsAt: true } }),
    ]);
    expect(subscription.startsAt).toEqual(organization.createdAt);
    await expect(prisma.subscription.findFirstOrThrow({ where: { organizationId: created.id }, include: { planVersion: true } })).resolves.toMatchObject({ planVersion: { planCode: 'CONNECT', version: 8, billingPeriod: 'MONTHLY', status: 'ACTIVE' } });
    await expect(organizations.list({ userId: secondUserId, sessionId: '00000000-0000-0000-0000-000000000002' })).resolves.toHaveLength(0);
    await expect(organizations.get({ userId: secondUserId, sessionId: '00000000-0000-0000-0000-000000000002' }, created.id)).rejects.toThrow();
    await expect(prisma.establishment.count({ where: { organizationId: created.id, isPrimary: true } })).resolves.toBe(1);
  });

  it('requires the explicit owner transfer workflow when owners concurrently attempt generic demotions', async () => {
    const ownerA = await auth.register({ email: 'owner-a-concurrency@example.com', password: 'correct horse battery staple', firstName: 'Owner', lastName: 'A' });
    const ownerB = await auth.register({ email: 'owner-b-concurrency@example.com', password: 'correct horse battery staple', firstName: 'Owner', lastName: 'B' });
    const sessionA = '00000000-0000-0000-0000-000000000031';
    const sessionB = '00000000-0000-0000-0000-000000000032';
    const created = await organizations.create({ userId: ownerA.id, sessionId: sessionA }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Owner concurrency tenant', handle: 'owner-concurrency-tenant', defaultCurrency: 'EUR', establishmentName: 'Head office',
    }) as { id: string };
    const membershipA = await prisma.membership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: created.id, userId: ownerA.id } } });
    const membershipB = await prisma.membership.create({ data: {
      id: crypto.randomUUID(), organizationId: created.id, userId: ownerB.id, role: 'OWNER', scopeMode: 'ALL_ESTABLISHMENTS', status: 'ACTIVE',
    } });

    const outcomes = await Promise.allSettled([
      organizations.updateMember({ userId: ownerA.id, sessionId: sessionA }, created.id, membershipB.id, { role: 'SALES' }),
      organizations.updateMember({ userId: ownerB.id, sessionId: sessionB }, created.id, membershipA.id, { role: 'SALES' }),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(0);
    expect(outcomes.filter((outcome) => outcome.status === 'rejected')).toHaveLength(2);
    await expect(prisma.membership.count({ where: { organizationId: created.id, role: 'OWNER', status: 'ACTIVE' } })).resolves.toBe(2);
  });

  it('transfers ownership only after the selected active recipient accepts, atomically and idempotently', async () => {
    const owner = await auth.register({ email: 'transfer-owner@example.com', password: 'correct horse battery staple', firstName: 'Current', lastName: 'Owner' });
    const recipient = await auth.register({ email: 'transfer-recipient@example.com', password: 'correct horse battery staple', firstName: 'New', lastName: 'Owner' });
    const outsider = await auth.register({ email: 'transfer-outsider@example.com', password: 'correct horse battery staple', firstName: 'Other', lastName: 'Member' });
    const ownerPrincipal = { userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000041' };
    const recipientPrincipal = { userId: recipient.id, sessionId: '00000000-0000-0000-0000-000000000042' };
    const outsiderPrincipal = { userId: outsider.id, sessionId: '00000000-0000-0000-0000-000000000043' };
    const organization = await organizations.create(ownerPrincipal, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Owner transfer tenant', handle: 'owner-transfer-tenant', defaultCurrency: 'CDF', establishmentName: 'Head office',
    }) as { id: string; establishment: { id: string } };
    await prisma.organizationEntitlement.create({ data: {
      id: crypto.randomUUID(), organizationId: organization.id, productCode: 'MONARQUE_CONNECT', moduleCode: 'ESTABLISHMENTS',
      effect: 'LIMIT_OVERRIDE', startsAt: new Date(Date.now() - 1_000), reason: 'C2 owner-transfer scope test fixture',
      limitsJson: { MAX_ESTABLISHMENTS: '2' }, createdByActor: 'PLATFORM:test',
    } });
    const secondEstablishment = await organizations.createEstablishment(ownerPrincipal, organization.id, { code: 'BRANCH', name: 'Branch', type: 'BRANCH' }) as { id: string };
    const recipientMembership = await prisma.membership.create({ data: {
      id: crypto.randomUUID(), organizationId: organization.id, userId: recipient.id, role: 'ADMIN', scopeMode: 'SELECTED_ESTABLISHMENTS', status: 'ACTIVE',
    } });
    const outsiderMembership = await prisma.membership.create({ data: {
      id: crypto.randomUUID(), organizationId: organization.id, userId: outsider.id, role: 'VIEWER', scopeMode: 'ALL_ESTABLISHMENTS', status: 'ACTIVE',
    } });
    await prisma.membershipEstablishmentScope.create({ data: { membershipId: recipientMembership.id, organizationId: organization.id, establishmentId: organization.establishment.id } });

    const foreignOwner = await auth.register({ email: 'foreign-transfer-owner@example.com', password: 'correct horse battery staple', firstName: 'Foreign', lastName: 'Owner' });
    const foreignOrganization = await organizations.create({ userId: foreignOwner.id, sessionId: '00000000-0000-0000-0000-000000000044' }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Foreign owner transfer tenant', handle: 'foreign-owner-transfer-tenant', defaultCurrency: 'CDF', establishmentName: 'Foreign office',
    }) as { id: string };
    const foreignMembership = await prisma.membership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: foreignOrganization.id, userId: foreignOwner.id } } });
    const crossTenantSource = await prisma.membership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } } });
    await expect(prisma.ownerTransfer.create({ data: {
      id: crypto.randomUUID(), organizationId: organization.id, sourceMembershipId: crossTenantSource.id,
      targetMembershipId: foreignMembership.id, reason: 'Cross-tenant database constraint proof', expiresAt: new Date(Date.now() + 60_000),
    } })).rejects.toThrow();

    const transfer = await organizations.createOwnerTransfer(ownerPrincipal, organization.id, { targetMembershipId: recipientMembership.id, reason: 'Planned governance handover' }) as { id: string; status: string };
    expect(transfer.status).toBe('PENDING');
    await expect(organizations.createOwnerTransfer(ownerPrincipal, organization.id, { targetMembershipId: recipientMembership.id, reason: 'Planned governance handover' })).resolves.toMatchObject({ id: transfer.id });
    await expect(organizations.getOwnerTransfer(recipientPrincipal, organization.id)).resolves.toMatchObject({ transfer: { id: transfer.id, targetMembershipId: recipientMembership.id } });
    await expect(organizations.getOwnerTransfer(outsiderPrincipal, organization.id)).rejects.toThrow();
    await expect(organizations.acceptOwnerTransfer(outsiderPrincipal, organization.id, transfer.id)).rejects.toThrow();
    await expect(organizations.acceptOwnerTransfer(recipientPrincipal, crypto.randomUUID(), transfer.id)).rejects.toThrow();

    const acceptances = await Promise.all([
      organizations.acceptOwnerTransfer(recipientPrincipal, organization.id, transfer.id),
      organizations.acceptOwnerTransfer(recipientPrincipal, organization.id, transfer.id),
    ]);
    expect(acceptances).toEqual(expect.arrayContaining([
      expect.objectContaining({ status: 'ACCEPTED', transferId: transfer.id }),
      expect.objectContaining({ status: 'ACCEPTED', transferId: transfer.id }),
    ]));
    await expect(prisma.membership.findUniqueOrThrow({ where: { id: recipientMembership.id }, include: { scopeLinks: true } })).resolves.toMatchObject({ role: 'OWNER', status: 'ACTIVE', scopeMode: 'ALL_ESTABLISHMENTS', scopeLinks: [] });
    await expect(prisma.membership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: organization.id, userId: owner.id } } })).resolves.toMatchObject({ role: 'ADMIN', status: 'ACTIVE' });
    await expect(prisma.membershipEstablishmentScope.count({ where: { membershipId: recipientMembership.id } })).resolves.toBe(0);
    await expect(prisma.ownerTransfer.findUniqueOrThrow({ where: { id: transfer.id } })).resolves.toMatchObject({ status: 'ACCEPTED' });
    await expect(prisma.auditEvent.count({ where: { organizationId: organization.id, action: 'OWNER_TRANSFER_ACCEPTED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId: organization.id, eventType: 'membership.owner_transfer.accepted' } })).resolves.toBe(1);
    await expect(prisma.membership.count({ where: { organizationId: organization.id, role: 'OWNER', status: 'ACTIVE' } })).resolves.toBe(1);
    expect(secondEstablishment.id).not.toBe(organization.establishment.id);
    expect(outsiderMembership.organizationId).toBe(organization.id);
  });

  it('supports recipient rejection, initiator cancellation, expiry, and one pending transfer under concurrency', async () => {
    const ownerA = await auth.register({ email: 'transfer-owner-a@example.com', password: 'correct horse battery staple', firstName: 'Owner', lastName: 'A' });
    const ownerB = await auth.register({ email: 'transfer-owner-b@example.com', password: 'correct horse battery staple', firstName: 'Owner', lastName: 'B' });
    const recipientA = await auth.register({ email: 'transfer-recipient-a@example.com', password: 'correct horse battery staple', firstName: 'Recipient', lastName: 'A' });
    const recipientB = await auth.register({ email: 'transfer-recipient-b@example.com', password: 'correct horse battery staple', firstName: 'Recipient', lastName: 'B' });
    const principalA = { userId: ownerA.id, sessionId: '00000000-0000-0000-0000-000000000051' };
    const principalB = { userId: ownerB.id, sessionId: '00000000-0000-0000-0000-000000000052' };
    const principalRecipientA = { userId: recipientA.id, sessionId: '00000000-0000-0000-0000-000000000053' };
    const principalRecipientB = { userId: recipientB.id, sessionId: '00000000-0000-0000-0000-000000000054' };
    const organization = await organizations.create(principalA, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Owner transfer lifecycle', handle: 'owner-transfer-lifecycle', defaultCurrency: 'CDF', establishmentName: 'Head office',
    }) as { id: string };
    await prisma.membership.create({ data: { id: crypto.randomUUID(), organizationId: organization.id, userId: ownerB.id, role: 'OWNER', scopeMode: 'ALL_ESTABLISHMENTS', status: 'ACTIVE' } });
    const memberA = await prisma.membership.create({ data: { id: crypto.randomUUID(), organizationId: organization.id, userId: recipientA.id, role: 'SALES', scopeMode: 'ALL_ESTABLISHMENTS', status: 'ACTIVE' } });
    const memberB = await prisma.membership.create({ data: { id: crypto.randomUUID(), organizationId: organization.id, userId: recipientB.id, role: 'VIEWER', scopeMode: 'ALL_ESTABLISHMENTS', status: 'ACTIVE' } });

    const simultaneous = await Promise.allSettled([
      organizations.createOwnerTransfer(principalA, organization.id, { targetMembershipId: memberA.id, reason: 'Transfer path one' }),
      organizations.createOwnerTransfer(principalB, organization.id, { targetMembershipId: memberB.id, reason: 'Transfer path two' }),
    ]);
    expect(simultaneous.filter((entry) => entry.status === 'fulfilled')).toHaveLength(1);
    expect(simultaneous.filter((entry) => entry.status === 'rejected')).toHaveLength(1);
    const pending = await prisma.ownerTransfer.findFirstOrThrow({ where: { organizationId: organization.id, status: 'PENDING' } });
    const recipientPrincipal = pending.targetMembershipId === memberA.id ? principalRecipientA : principalRecipientB;
    const initiatorPrincipal = pending.sourceMembershipId === (await prisma.membership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: organization.id, userId: ownerA.id } } })).id ? principalA : principalB;

    await organizations.rejectOwnerTransfer(recipientPrincipal, organization.id, pending.id);
    await expect(prisma.ownerTransfer.findUniqueOrThrow({ where: { id: pending.id } })).resolves.toMatchObject({ status: 'REJECTED' });
    const canceled = await organizations.createOwnerTransfer(initiatorPrincipal, organization.id, { targetMembershipId: pending.targetMembershipId, reason: 'Canceled follow-up request' }) as { id: string };
    await organizations.cancelOwnerTransfer(initiatorPrincipal, organization.id, canceled.id);
    await expect(prisma.ownerTransfer.findUniqueOrThrow({ where: { id: canceled.id } })).resolves.toMatchObject({ status: 'CANCELED' });
    const expiring = await organizations.createOwnerTransfer(initiatorPrincipal, organization.id, { targetMembershipId: pending.targetMembershipId, reason: 'Expiring follow-up request' }) as { id: string };
    const expiredAt = new Date(Date.now() - 1_000);
    await prisma.ownerTransfer.update({ where: { id: expiring.id }, data: { createdAt: new Date(expiredAt.getTime() - 60_000), expiresAt: expiredAt } });
    await expect(organizations.acceptOwnerTransfer(recipientPrincipal, organization.id, expiring.id)).rejects.toThrow();
    await expect(prisma.ownerTransfer.findUniqueOrThrow({ where: { id: expiring.id } })).resolves.toMatchObject({ status: 'EXPIRED' });
    await expect(prisma.auditEvent.count({ where: { organizationId: organization.id, action: { in: ['OWNER_TRANSFER_REJECTED', 'OWNER_TRANSFER_CANCELED', 'OWNER_TRANSFER_EXPIRED'] } } })).resolves.toBe(3);
  });

  it('accepts a hashed, single-use invitation with a selected establishment scope', async () => {
    const owner = await auth.register({ email: 'owner3@example.com', password: 'correct horse battery staple', firstName: 'Owner', lastName: 'Three' });
    const invited = await auth.register({ email: 'member@example.com', password: 'correct horse battery staple', firstName: 'Member', lastName: 'User' });
    const requestedEnterprise = {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Tenant C', handle: 'tenant-c', defaultCurrency: 'EUR', establishmentName: 'Head office', planCode: 'ENTERPRISE',
    } as unknown as Parameters<typeof organizations.create>[1];
    const created = await organizations.create({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000003' }, requestedEnterprise) as { id: string; planCode: string; establishment: { id: string } };
    expect(created.planCode).toBe('CONNECT');
    await expect(prisma.subscription.findFirst({ where: { organizationId: created.id }, include: { planVersion: true } })).resolves.toMatchObject({ planVersion: { planCode: 'CONNECT' } });
    const secondEstablishment = { id: crypto.randomUUID() };
    const invitation = await invitations.create({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000003' }, created.id, { email: 'member@example.com', role: 'VIEWER', scopeMode: 'SELECTED_ESTABLISHMENTS', establishmentIds: [created.establishment.id] }) as { id: string; token: string };
    const acceptKey = crypto.randomUUID();
    const invitedPrincipal = { userId: invited.id, sessionId: '00000000-0000-0000-0000-000000000004' };
    const concurrentAcceptances = await Promise.all([
      invitations.accept(invitedPrincipal, invitation.token, acceptKey) as Promise<{ membershipId: string }>,
      invitations.accept(invitedPrincipal, invitation.token, acceptKey) as Promise<{ membershipId: string }>,
    ]);
    const accepted = concurrentAcceptances[0];
    if (!accepted) throw new Error('Expected an invitation acceptance result');
    expect(concurrentAcceptances.map(({ membershipId }) => membershipId)).toEqual([accepted.membershipId, accepted.membershipId]);
    expect(accepted.membershipId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(invitations.accept({ userId: invited.id, sessionId: '00000000-0000-0000-0000-000000000004' }, invitation.token, acceptKey)).resolves.toMatchObject({ membershipId: accepted.membershipId });
    await expect(invitations.accept({ userId: invited.id, sessionId: '00000000-0000-0000-0000-000000000004' }, invitation.token, crypto.randomUUID())).rejects.toThrow();
    const membership = await prisma.membership.findUnique({ where: { id: accepted.membershipId }, include: { scopeLinks: true } });
    expect(membership?.scopeMode).toBe('SELECTED_ESTABLISHMENTS');
    expect(membership?.scopeLinks).toHaveLength(1);
    await expect(organizations.updateMember({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000003' }, created.id, accepted.membershipId, { role: 'SALES' })).resolves.toMatchObject({ role: 'SALES', scopeMode: 'SELECTED_ESTABLISHMENTS', establishmentIds: [created.establishment.id] });
    await expect(prisma.membershipEstablishmentScope.count({ where: { membershipId: accepted.membershipId } })).resolves.toBe(1);
    await expect(prisma.auditEvent.count({ where: { organizationId: created.id, action: 'INVITATION_ACCEPTED', targetId: invitation.id } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId: created.id, eventType: 'membership.invitation.accepted' } })).resolves.toBe(1);
    await expect(organizations.updateMember({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000003' }, created.id, accepted.membershipId, { status: 'SUSPENDED' })).resolves.toMatchObject({ status: 'SUSPENDED' });
    await expect(prisma.membership.count({ where: { organizationId: created.id, status: 'ACTIVE' } })).resolves.toBe(1);
    await expect(quotas.listForProduct('MONARQUE_CONNECT', created.id)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', used: '1', limit: '2', reserved: '0' })]));
    await expect(organizations.updateMember({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000003' }, created.id, accepted.membershipId, { status: 'ACTIVE' })).resolves.toMatchObject({ status: 'ACTIVE' });
    await expect(prisma.membership.count({ where: { organizationId: created.id, status: 'ACTIVE' } })).resolves.toBe(2);
    await expect(quotas.listForProduct('MONARQUE_CONNECT', created.id)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', used: '2', limit: '2', reserved: '0' })]));
    await expect(organizations.update({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000003' }, created.id, { name: 'Tenant C updated' })).resolves.toMatchObject({ name: 'Tenant C updated' });
    await expect(organizations.update({ userId: invited.id, sessionId: '00000000-0000-0000-0000-000000000004' }, created.id, { name: 'Unauthorized update' })).rejects.toThrow();
    await expect(organizations.getEstablishment({ userId: invited.id, sessionId: '00000000-0000-0000-0000-000000000004' }, created.id, created.establishment.id)).resolves.toMatchObject({ id: created.establishment.id });
    await expect(organizations.getEstablishment({ userId: invited.id, sessionId: '00000000-0000-0000-0000-000000000004' }, created.id, secondEstablishment.id)).rejects.toThrow();
  });

  it('records logout as an auditable session revocation', async () => {
    const owner = await auth.register({ email: 'logout@example.com', password: 'correct horse battery staple', firstName: 'Logout', lastName: 'User' });
    const tokens = await auth.login({ identifier: owner.email, password: 'correct horse battery staple' });
    await auth.logout({ userId: owner.id, sessionId: tokens.sessionId });
    await expect(prisma.auditEvent.findFirst({ where: { actorUserId: owner.id, action: 'SESSION_REVOKED' }, orderBy: { occurredAt: 'desc' } })).resolves.toMatchObject({ targetType: 'RefreshSession' });
  });

  it('limits logout to the authenticated user and selected session', async () => {
    const owner = await auth.register({ email: 'logout-scope-owner@example.com', password: 'correct horse battery staple', firstName: 'Logout', lastName: 'Owner' });
    const other = await auth.register({ email: 'logout-scope-other@example.com', password: 'correct horse battery staple', firstName: 'Other', lastName: 'User' });
    const ownerSession = await auth.login({ identifier: owner.email, password: 'correct horse battery staple' });
    const otherSession = await auth.login({ identifier: other.email, password: 'correct horse battery staple' });

    // Even if a caller supplies another user's session id to the service, both
    // principal fields must match before any refresh session is revoked.
    await auth.logout({ userId: owner.id, sessionId: otherSession.sessionId });
    await expect(prisma.refreshSession.findUniqueOrThrow({ where: { id: otherSession.sessionId } })).resolves.toMatchObject({ revokedAt: null });

    await auth.logout({ userId: owner.id, sessionId: ownerSession.sessionId });
    const revokedOwnerSession = await prisma.refreshSession.findUniqueOrThrow({ where: { id: ownerSession.sessionId }, select: { revokedAt: true } });
    expect(revokedOwnerSession.revokedAt).toBeInstanceOf(Date);
    await expect(prisma.refreshSession.findUniqueOrThrow({ where: { id: otherSession.sessionId } })).resolves.toMatchObject({ revokedAt: null });
    await expect(prisma.auditEvent.count({ where: { actorUserId: owner.id, action: 'SESSION_REVOKED' } })).resolves.toBe(1);
    await expect(prisma.auditEvent.count({ where: { actorUserId: other.id, action: 'SESSION_REVOKED' } })).resolves.toBe(0);
  });

  it('changes only the authenticated user password, revokes other sessions and keeps the current session', async () => {
    const owner = await auth.register({ email: 'password-scope-owner@example.com', password: 'correct horse battery staple', firstName: 'Password', lastName: 'Owner' });
    const other = await auth.register({ email: 'password-scope-other@example.com', password: 'correct horse battery staple', firstName: 'Other', lastName: 'User' });
    const currentSession = await auth.login({ identifier: owner.email, password: 'correct horse battery staple' });
    const otherOwnerSession = await auth.login({ identifier: owner.email, password: 'correct horse battery staple' });
    const unrelatedSession = await auth.login({ identifier: other.email, password: 'correct horse battery staple' });

    await auth.changePassword({ userId: owner.id, sessionId: currentSession.sessionId }, {
      currentPassword: 'correct horse battery staple', newPassword: 'new correct horse battery staple',
    });

    await expect(prisma.refreshSession.findUniqueOrThrow({ where: { id: currentSession.sessionId } })).resolves.toMatchObject({ revokedAt: null });
    const revokedOtherOwnerSession = await prisma.refreshSession.findUniqueOrThrow({ where: { id: otherOwnerSession.sessionId }, select: { revokedAt: true } });
    expect(revokedOtherOwnerSession.revokedAt).toBeInstanceOf(Date);
    await expect(prisma.refreshSession.findUniqueOrThrow({ where: { id: unrelatedSession.sessionId } })).resolves.toMatchObject({ revokedAt: null });
    await expect(auth.login({ identifier: owner.email, password: 'correct horse battery staple' })).rejects.toThrow();
    const newCredentialSession = await auth.login({ identifier: owner.email, password: 'new correct horse battery staple' });
    expect(typeof newCredentialSession.sessionId).toBe('string');
    await expect(prisma.auditEvent.count({ where: { actorUserId: owner.id, action: 'SESSION_REVOKED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { eventType: 'identity.session.revoked', aggregateId: owner.id } })).resolves.toBe(1);
    await expect(prisma.auditEvent.count({ where: { actorUserId: other.id, action: 'SESSION_REVOKED' } })).resolves.toBe(0);
  });

  it('does not mutate credentials or sessions when password change reauthentication fails', async () => {
    const owner = await auth.register({ email: 'password-reject-owner@example.com', password: 'correct horse battery staple', firstName: 'Password', lastName: 'Owner' });
    const currentSession = await auth.login({ identifier: owner.email, password: 'correct horse battery staple' });
    const secondSession = await auth.login({ identifier: owner.email, password: 'correct horse battery staple' });

    await expect(auth.changePassword({ userId: owner.id, sessionId: currentSession.sessionId }, {
      currentPassword: 'wrong current password', newPassword: 'attacker supplied new password',
    })).rejects.toThrow();

    await expect(prisma.refreshSession.findUniqueOrThrow({ where: { id: currentSession.sessionId } })).resolves.toMatchObject({ revokedAt: null });
    await expect(prisma.refreshSession.findUniqueOrThrow({ where: { id: secondSession.sessionId } })).resolves.toMatchObject({ revokedAt: null });
    const unchangedCredentialSession = await auth.login({ identifier: owner.email, password: 'correct horse battery staple' });
    expect(typeof unchangedCredentialSession.sessionId).toBe('string');
    await expect(prisma.auditEvent.count({ where: { actorUserId: owner.id, action: 'SESSION_REVOKED' } })).resolves.toBe(0);
  });

  it('enforces explicit commercial module activation with idempotent audit and outbox behavior', async () => {
    const owner = await auth.register({ email: 'activation@example.com', password: 'correct horse battery staple', firstName: 'Activation', lastName: 'Owner' });
    const created = await organizations.create({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000005' }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Activation tenant', handle: 'activation-tenant', defaultCurrency: 'EUR', establishmentName: 'Head office',
    }) as { id: string };
    await expect(organizations.quotas({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000005' }, created.id)).resolves.toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', limit: '2', used: '1', reserved: '0' })]));

    await expect(organizations.updateModuleActivation({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000005' }, created.id, 'CATALOG', false, 'disable for onboarding')).resolves.toMatchObject({ moduleCode: 'CATALOG', enabled: false, changed: true });
    await expect(organizations.updateModuleActivation({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000005' }, created.id, 'CATALOG', false, 'duplicate callback')).resolves.toMatchObject({ changed: false });
    const capabilities = await organizations.capabilities({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000005' }, created.id) as { modules: Array<{ code: string; allowed: boolean; reason: string }> };
    expect(capabilities.modules).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'CATALOG', allowed: false, reason: 'MODULE_DEACTIVATED' })]));
    await expect(prisma.auditEvent.count({ where: { organizationId: created.id, action: 'MODULE_ACTIVATION_CHANGED' } })).resolves.toBe(1);
    await expect(prisma.outboxEvent.count({ where: { organizationId: created.id, eventType: 'module.activation_changed' } })).resolves.toBe(1);
    await expect(organizations.updateModuleActivation({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000005' }, created.id, 'AUTH', false, 'must fail')).rejects.toThrow();
    await expect(organizations.updateModuleActivation({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000005' }, created.id, 'CATALOG', true, 're-enable after onboarding')).resolves.toMatchObject({ enabled: true, changed: true });
  });

  it('keeps legacy capability and quota surfaces scoped to Connect when ZAMUREK is active', async () => {
    const owner = await auth.register({ email: 'product-scope@example.com', password: 'correct horse battery staple', firstName: 'Product', lastName: 'Owner' });
    const created = await organizations.create({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000006' }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Dual product tenant', handle: 'dual-product-tenant', defaultCurrency: 'EUR', establishmentName: 'Head office',
    }) as { id: string };
    const moduleCode = `ZAMUREK_TEST_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const planCode = `ZAMUREK_TEST_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    await prisma.moduleCatalog.create({ data: { code: moduleCode, displayName: 'ZAMUREK-only compatibility probe', pillar: 'ZAMUREK', isCore: false } });
    await prisma.productModule.create({ data: { productCode: 'ZAMUREK', moduleCode } });
    await prisma.plan.create({ data: { code: planCode, name: 'ZAMUREK compatibility probe', productCode: 'ZAMUREK' } });
    const zamurekVersion = await prisma.planVersion.create({ data: { id: crypto.randomUUID(), productCode: 'ZAMUREK', planCode, version: 1, status: 'ACTIVE', currency: 'USD', billingPeriod: 'MONTHLY' } });
    await prisma.planVersionModule.create({ data: { planVersionId: zamurekVersion.id, productCode: 'ZAMUREK', moduleCode, defaultEnabled: true } });
    await prisma.planVersionQuota.create({ data: { id: crypto.randomUUID(), planVersionId: zamurekVersion.id, quotaCode: 'MAX_USERS', unit: 'COUNT', mode: 'CAPACITY', limitValue: 1n } });
    await prisma.subscription.create({ data: { id: crypto.randomUUID(), organizationId: created.id, productCode: 'ZAMUREK', planVersionId: zamurekVersion.id, status: 'ACTIVE', startsAt: new Date(Date.now() - 1000) } });
    await prisma.organizationModuleActivation.create({ data: { id: crypto.randomUUID(), organizationId: created.id, productCode: 'ZAMUREK', moduleCode, enabled: true } });
    await prisma.organizationEntitlement.create({ data: { id: crypto.randomUUID(), organizationId: created.id, productCode: 'ZAMUREK', moduleCode, effect: 'ALLOW', startsAt: new Date(Date.now() - 1000), reason: 'Product isolation regression', createdByActor: 'PLATFORM:test' } });

    const principal = { userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000006' };
    const capabilities = await organizations.capabilities(principal, created.id) as { plan: { code: string } | null; modules: Array<{ code: string; allowed: boolean; reason: string }>; productCode?: string };
    const modules = await organizations.modules(principal, created.id) as Array<{ code: string; allowed: boolean; reason: string }>;
    const quotas = await organizations.quotas(principal, created.id) as Array<{ quotaCode: string; limit: string }>;

    expect(capabilities.plan?.code).toBe('CONNECT');
    expect(capabilities).not.toHaveProperty('productCode');
    expect(capabilities.modules).toEqual(expect.arrayContaining([expect.objectContaining({ code: moduleCode, allowed: false, reason: 'MODULE_NOT_INCLUDED' })]));
    expect(modules).toEqual(expect.arrayContaining([expect.objectContaining({ code: moduleCode, allowed: false, reason: 'MODULE_NOT_INCLUDED' })]));
    expect(quotas).toEqual(expect.arrayContaining([expect.objectContaining({ quotaCode: 'MAX_USERS', limit: '2' })]));
  });

  it('exposes project read and write permissions without granting writes to read-only members', async () => {
    const owner = await auth.register({ email: 'project-capabilities@example.com', password: 'correct horse battery staple', firstName: 'Project', lastName: 'Owner' });
    const created = await organizations.create({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000008' }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Project capabilities tenant', handle: 'project-capabilities-tenant', defaultCurrency: 'EUR', establishmentName: 'Head office',
    }) as { id: string };
    const principal = { userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000008' };
    const ownerCapabilities = await organizations.capabilities(principal, created.id) as { permissions: string[] };
    expect(ownerCapabilities.permissions).toEqual(expect.arrayContaining(['projects:read', 'projects:write', 'inventory:read', 'inventory:write']));

    const membership = await prisma.membership.findUniqueOrThrow({ where: { organizationId_userId: { organizationId: created.id, userId: owner.id } } });
    await prisma.membership.update({ where: { id: membership.id }, data: { role: 'VIEWER' } });
    const viewerCapabilities = await organizations.capabilities(principal, created.id) as { permissions: string[] };
    expect(viewerCapabilities.permissions).toEqual(expect.arrayContaining(['projects:read', 'inventory:read']));
    expect(viewerCapabilities.permissions).not.toEqual(expect.arrayContaining(['projects:write', 'inventory:write']));
  });

  it('authorizes product modules from PostgreSQL without crossing product, tenant, or establishment boundaries', async () => {
    const owner = await auth.register({ email: 'product-auth@example.com', password: 'correct horse battery staple', firstName: 'Product', lastName: 'Owner' });
    const other = await auth.register({ email: 'product-auth-other@example.com', password: 'correct horse battery staple', firstName: 'Other', lastName: 'Tenant' });
    const created = await organizations.create({ userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000007' }, {
      businessTypeCode: 'COMMERCE_DISTRIBUTION', name: 'Product authorization tenant', handle: 'product-authorization-tenant', defaultCurrency: 'EUR', establishmentName: 'Head office',
    }) as { id: string; establishment: { id: string } };
    const principal = { userId: owner.id, sessionId: '00000000-0000-0000-0000-000000000007' };
    // The default CONNECT plan includes one establishment. Grant a test-only
    // capacity override before creating the second site used by the scope check.
    await prisma.organizationEntitlement.create({ data: {
      id: crypto.randomUUID(), organizationId: created.id, productCode: 'MONARQUE_CONNECT',
      moduleCode: 'ESTABLISHMENTS', effect: 'LIMIT_OVERRIDE', startsAt: new Date(Date.now() - 1_000),
      reason: 'C2 establishment-scope test fixture', limitsJson: { MAX_ESTABLISHMENTS: '2' }, createdByActor: 'PLATFORM:test',
    } });
    const moduleCode = `ZAMUREK_AUTH_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
    const planCode = `ZAMUREK_AUTH_${crypto.randomUUID().slice(0, 8).toUpperCase()}`;

    await prisma.moduleCatalog.create({ data: { code: moduleCode, displayName: 'C2 product authorization probe', pillar: 'ZAMUREK', isCore: false } });
    await prisma.productModule.create({ data: { productCode: 'ZAMUREK', moduleCode } });
    await prisma.plan.create({ data: { code: planCode, name: 'C2 product authorization probe', productCode: 'ZAMUREK' } });
    const version = await prisma.planVersion.create({ data: { id: crypto.randomUUID(), productCode: 'ZAMUREK', planCode, version: 1, status: 'ACTIVE', currency: 'USD', billingPeriod: 'MONTHLY' } });
    await prisma.planVersionModule.create({ data: { planVersionId: version.id, productCode: 'ZAMUREK', moduleCode, defaultEnabled: true } });
    await prisma.subscription.create({ data: { id: crypto.randomUUID(), organizationId: created.id, productCode: 'ZAMUREK', planVersionId: version.id, status: 'ACTIVE', startsAt: new Date(Date.now() - 1_000) } });
    await prisma.organizationModuleActivation.create({ data: { id: crypto.randomUUID(), organizationId: created.id, productCode: 'ZAMUREK', moduleCode, enabled: true } });

    const productContext = await authorization.requireModuleForProduct(principal, created.id, 'ZAMUREK', moduleCode, 'organization:read');
    expect(productContext).toMatchObject({
      productCode: 'ZAMUREK', actorType: 'STAFF', organizationId: created.id,
      authorizationProvenance: { kind: 'ACTIVE_TENANT_MEMBERSHIP', membershipId: productContext.membershipId },
    });
    await expect(prisma.$transaction((tx) => authorization.requireModuleForProductInTransaction(
      tx, principal, created.id, 'ZAMUREK', moduleCode, 'organization:read',
    ))).resolves.toMatchObject({ productCode: 'ZAMUREK', actorType: 'STAFF', membershipId: productContext.membershipId });

    await expect(authorization.requireModuleForProduct(principal, created.id, 'ZAMUREK', 'CRM', 'crm:read')).rejects.toThrow();
    await expect(authorization.requireModuleForProduct(
      { userId: other.id, sessionId: '00000000-0000-0000-0000-000000000008' }, created.id, 'ZAMUREK', moduleCode, 'organization:read',
    )).rejects.toThrow();

    const secondEstablishment = await organizations.createEstablishment(principal, created.id, { code: 'SECOND', name: 'Second site', type: 'BRANCH' }) as { id: string };
    await prisma.membership.update({ where: { id: productContext.membershipId }, data: { scopeMode: 'SELECTED_ESTABLISHMENTS' } });
    await prisma.membershipEstablishmentScope.create({ data: {
      membershipId: productContext.membershipId,
      organizationId: created.id,
      establishmentId: created.establishment.id,
    } });
    const scopedContext = await authorization.requireModuleForProduct(principal, created.id, 'ZAMUREK', moduleCode, 'organization:read');
    expect(scopedContext.establishmentIds).toEqual([created.establishment.id]);
    await expect(authorization.assertEstablishment(scopedContext, created.establishment.id)).resolves.toBeUndefined();
    await expect(authorization.assertEstablishment(scopedContext, secondEstablishment.id)).rejects.toThrow();

    await prisma.subscription.updateMany({ where: { organizationId: created.id, productCode: 'ZAMUREK' }, data: { status: 'SUSPENDED' } });
    await expect(authorization.requireModuleForProduct(principal, created.id, 'ZAMUREK', moduleCode, 'organization:read')).rejects.toThrow();
    await expect(authorization.requireModule(principal, created.id, 'AUTH', 'organization:read')).resolves.toMatchObject({ organizationId: created.id });

    await prisma.organization.update({ where: { id: created.id }, data: { status: 'SUSPENDED' } });
    await expect(authorization.requireModule(principal, created.id, 'AUTH', 'organization:read')).rejects.toThrow();
    await expect(authorization.requireModuleForProduct(principal, created.id, 'ZAMUREK', moduleCode, 'organization:read')).rejects.toThrow();
  });
});
