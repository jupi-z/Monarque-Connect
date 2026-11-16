import type { ProductCode } from '../products/product-code.js';

export type AgentActionClass = 'A0' | 'A1' | 'A2' | 'A3' | 'A4';
export type AgentPolicyReason =
  | 'ALLOW'
  | 'MISSING_SCOPE'
  | 'SCOPE_MISMATCH'
  | 'SUSPENDED'
  | 'DELEGATION_EXPIRED'
  | 'TOOL_NOT_GRANTED'
  | 'PERMISSION_DENIED'
  | 'ACTION_CLASS_MISMATCH'
  | 'PROHIBITED_ACTION'
  | 'APPROVAL_REQUIRED'
  | 'APPROVAL_INVALID'
  | 'APPROVAL_EXPIRED';

export interface AgentToolDefinition {
  readonly toolId: string;
  readonly version: number;
  readonly actionClass: AgentActionClass;
  readonly productCodes: readonly ProductCode[];
  readonly requiredPermission: string;
  readonly approvalRequired: boolean;
}

export interface AgentActionProposalContext {
  readonly proposalId: string;
  readonly proposalDigest: string;
  readonly organizationId: string;
  readonly productCode: ProductCode;
  readonly establishmentId: string | null;
  readonly actionClass: AgentActionClass;
  readonly toolId: string;
  readonly toolVersion: number;
  readonly expiresAt: Date;
}

/** All values in this context must be resolved or revalidated by Core services. */
export interface TrustedAgentPolicyContext {
  readonly organizationId: string | null;
  readonly productCode: ProductCode | null;
  readonly establishmentId: string | null;
  readonly delegationExpiresAt: Date | null;
  readonly allowedToolIds: ReadonlySet<string>;
  readonly allowedProductCodes: ReadonlySet<ProductCode>;
  readonly allowedEstablishmentIds: ReadonlySet<string>;
  readonly allowedPermissions: ReadonlySet<string>;
  readonly globallySuspended: boolean;
  readonly productSuspended: boolean;
}

export interface VerifiedHumanApproval {
  readonly proposalId: string;
  readonly proposalDigest: string;
  readonly organizationId: string;
  readonly productCode: ProductCode;
  readonly establishmentId: string | null;
  readonly approvedAt: Date;
  readonly expiresAt: Date;
  readonly revokedAt: Date | null;
  /** True only after the Core revalidates the approver's current permission. */
  readonly approverStillAuthorized: boolean;
}

export interface AgentPolicyResult {
  readonly allowed: boolean;
  readonly reasonCode: AgentPolicyReason;
}

/**
 * Pure fail-closed policy check. This does not authenticate agents, persist approvals,
 * execute tools, or replace transaction-time authorization in the owning domain.
 */
export function evaluateAgentActionPolicy(input: {
  now: Date;
  context: TrustedAgentPolicyContext;
  proposal: AgentActionProposalContext;
  tool: AgentToolDefinition;
  approval?: VerifiedHumanApproval;
}): AgentPolicyResult {
  const { context, proposal, tool, now } = input;
  if (
    !Number.isFinite(now.getTime()) ||
    !context.organizationId ||
    !context.productCode ||
    !context.delegationExpiresAt ||
    !Number.isFinite(context.delegationExpiresAt.getTime()) ||
    !Number.isFinite(proposal.expiresAt.getTime())
  ) {
    return deny('MISSING_SCOPE');
  }
  if (proposal.expiresAt.getTime() <= now.getTime()) return deny('APPROVAL_EXPIRED');
  if (
    context.organizationId !== proposal.organizationId ||
    context.productCode !== proposal.productCode ||
    context.establishmentId !== proposal.establishmentId
  ) {
    return deny('SCOPE_MISMATCH');
  }
  if (context.globallySuspended || context.productSuspended) return deny('SUSPENDED');
  if (context.delegationExpiresAt.getTime() <= now.getTime()) return deny('DELEGATION_EXPIRED');
  if (proposal.actionClass === 'A4' || tool.actionClass === 'A4') return deny('PROHIBITED_ACTION');
  if (proposal.actionClass !== tool.actionClass) return deny('ACTION_CLASS_MISMATCH');
  if (
    proposal.toolId !== tool.toolId ||
    proposal.toolVersion !== tool.version ||
    !context.allowedToolIds.has(tool.toolId) ||
    !tool.productCodes.includes(proposal.productCode) ||
    !context.allowedProductCodes.has(proposal.productCode)
  ) {
    return deny('TOOL_NOT_GRANTED');
  }
  if (
    proposal.establishmentId !== null &&
    !context.allowedEstablishmentIds.has(proposal.establishmentId)
  ) {
    return deny('SCOPE_MISMATCH');
  }
  if (!context.allowedPermissions.has(tool.requiredPermission)) return deny('PERMISSION_DENIED');

  const approvalRequired = tool.approvalRequired || tool.actionClass === 'A3';
  if (!approvalRequired) return { allowed: true, reasonCode: 'ALLOW' };
  const approval = input.approval;
  if (!approval) return deny('APPROVAL_REQUIRED');
  if (
    approval.revokedAt !== null ||
    !approval.approverStillAuthorized ||
    approval.proposalId !== proposal.proposalId ||
    approval.proposalDigest !== proposal.proposalDigest ||
    approval.organizationId !== proposal.organizationId ||
    approval.productCode !== proposal.productCode ||
    approval.establishmentId !== proposal.establishmentId ||
    !Number.isFinite(approval.approvedAt.getTime()) ||
    !Number.isFinite(approval.expiresAt.getTime()) ||
    approval.expiresAt.getTime() <= approval.approvedAt.getTime() ||
    approval.approvedAt.getTime() > now.getTime()
  ) {
    return deny('APPROVAL_INVALID');
  }
  if (approval.expiresAt.getTime() <= now.getTime()) return deny('APPROVAL_EXPIRED');
  return { allowed: true, reasonCode: 'ALLOW' };
}

function deny(reasonCode: AgentPolicyReason): AgentPolicyResult {
  return { allowed: false, reasonCode };
}
