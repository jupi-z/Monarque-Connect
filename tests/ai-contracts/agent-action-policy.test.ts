import { describe, expect, it } from 'vitest';
import {
  evaluateAgentActionPolicy,
  type AgentActionProposalContext,
  type AgentToolDefinition,
  type TrustedAgentPolicyContext,
  type VerifiedHumanApproval,
} from '../../src/ai-contracts/agent-action-policy.js';

const now = new Date('2026-11-16T12:00:00.000Z');
const proposal: AgentActionProposalContext = {
  proposalId: 'proposal-1', proposalDigest: 'a'.repeat(64), organizationId: 'org-a',
  productCode: 'MONARQUE_CONNECT', establishmentId: 'est-a', actionClass: 'A3', toolId: 'invoice.issue',
  toolVersion: 1, expiresAt: new Date('2026-11-16T12:05:00.000Z'),
};
const tool: AgentToolDefinition = {
  toolId: 'invoice.issue', version: 1, actionClass: 'A3', productCodes: ['MONARQUE_CONNECT'],
  requiredPermission: 'INVOICE_ISSUE', approvalRequired: false,
};
const context: TrustedAgentPolicyContext = {
  organizationId: 'org-a', productCode: 'MONARQUE_CONNECT', establishmentId: 'est-a',
  delegationExpiresAt: new Date('2026-11-16T13:00:00.000Z'), allowedToolIds: new Set(['invoice.issue']),
  allowedProductCodes: new Set(['MONARQUE_CONNECT']), allowedEstablishmentIds: new Set(['est-a']),
  allowedPermissions: new Set(['INVOICE_ISSUE']), globallySuspended: false, productSuspended: false,
};
const approval: VerifiedHumanApproval = {
  proposalId: proposal.proposalId, proposalDigest: proposal.proposalDigest, organizationId: proposal.organizationId,
  productCode: proposal.productCode, establishmentId: proposal.establishmentId,
  approvedAt: new Date('2026-11-16T11:00:00.000Z'), expiresAt: new Date('2026-11-16T12:30:00.000Z'),
  revokedAt: null, approverStillAuthorized: true,
};

describe('agent action policy boundary', () => {
  it('fails closed when tenant or product context is absent', () => {
    expect(evaluateAgentActionPolicy({ now, context: { ...context, organizationId: null }, proposal, tool }).reasonCode).toBe('MISSING_SCOPE');
    expect(evaluateAgentActionPolicy({ now, context: { ...context, productCode: null }, proposal, tool }).reasonCode).toBe('MISSING_SCOPE');
  });

  it('denies cross-tenant and cross-product proposals', () => {
    expect(evaluateAgentActionPolicy({ now, context, proposal: { ...proposal, organizationId: 'org-b' }, tool }).reasonCode).toBe('SCOPE_MISMATCH');
    expect(evaluateAgentActionPolicy({ now, context, proposal: { ...proposal, productCode: 'ZAMUREK' }, tool }).reasonCode).toBe('SCOPE_MISMATCH');
  });

  it('requires a current, exact approval for high-impact actions', () => {
    expect(evaluateAgentActionPolicy({ now, context, proposal, tool }).reasonCode).toBe('APPROVAL_REQUIRED');
    expect(evaluateAgentActionPolicy({ now, context, proposal, tool, approval }).allowed).toBe(true);
    expect(evaluateAgentActionPolicy({ now, context, proposal, tool, approval: { ...approval, proposalDigest: 'b'.repeat(64) } }).reasonCode).toBe('APPROVAL_INVALID');
    expect(evaluateAgentActionPolicy({ now, context, proposal, tool, approval: { ...approval, expiresAt: now } }).reasonCode).toBe('APPROVAL_EXPIRED');
    expect(evaluateAgentActionPolicy({ now, context, proposal, tool, approval: { ...approval, approverStillAuthorized: false } }).reasonCode).toBe('APPROVAL_INVALID');
  });

  it('denies prohibited, suspended, expired and ungranted actions', () => {
    expect(evaluateAgentActionPolicy({ now, context, proposal: { ...proposal, actionClass: 'A4' }, tool: { ...tool, actionClass: 'A4' }, approval }).reasonCode).toBe('PROHIBITED_ACTION');
    expect(evaluateAgentActionPolicy({ now, context: { ...context, productSuspended: true }, proposal, tool, approval }).reasonCode).toBe('SUSPENDED');
    expect(evaluateAgentActionPolicy({ now, context: { ...context, delegationExpiresAt: now }, proposal, tool, approval }).reasonCode).toBe('DELEGATION_EXPIRED');
    expect(evaluateAgentActionPolicy({ now, context: { ...context, allowedPermissions: new Set() }, proposal, tool, approval }).reasonCode).toBe('PERMISSION_DENIED');
  });

  it('requires approval when the trusted tool definition requires it', () => {
    const draftProposal = { ...proposal, actionClass: 'A1' as const };
    const draftTool = { ...tool, actionClass: 'A1' as const, approvalRequired: true };
    expect(evaluateAgentActionPolicy({ now, context, proposal: draftProposal, tool: draftTool }).reasonCode).toBe('APPROVAL_REQUIRED');
  });

  it('rejects expired proposals and a changed tool version', () => {
    expect(evaluateAgentActionPolicy({ now, context, proposal: { ...proposal, expiresAt: now }, tool, approval }).reasonCode).toBe('APPROVAL_EXPIRED');
    expect(evaluateAgentActionPolicy({ now, context, proposal: { ...proposal, toolVersion: 2 }, tool, approval }).reasonCode).toBe('TOOL_NOT_GRANTED');
  });
});
