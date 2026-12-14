import type { Permission } from './authorization.service.js';

export type PermissionScope = 'ORGANIZATION' | 'PRODUCT';
export type PermissionRisk = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type PermissionSensitivity = 'INTERNAL' | 'PERSONAL' | 'CONFIDENTIAL' | 'FINANCIAL';

export type PermissionDefinition = {
  /** Canonical Core module responsible for the operation. */
  moduleCode: string;
  /** Target scope for future access assignments; legacy APIs keep their existing resolver behavior. */
  scope: PermissionScope;
  risk: PermissionRisk;
  sensitivity: PermissionSensitivity;
};

const organizationPermissions = {
  'organization:read': { moduleCode: 'ORGANIZATION', scope: 'ORGANIZATION', risk: 'LOW', sensitivity: 'INTERNAL' },
  'organization:write': { moduleCode: 'ORGANIZATION', scope: 'ORGANIZATION', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'establishments:read': { moduleCode: 'ORGANIZATION', scope: 'ORGANIZATION', risk: 'LOW', sensitivity: 'INTERNAL' },
  'establishments:write': { moduleCode: 'ORGANIZATION', scope: 'ORGANIZATION', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'memberships:write': { moduleCode: 'ACCESS_CONTROL', scope: 'ORGANIZATION', risk: 'CRITICAL', sensitivity: 'CONFIDENTIAL' },
  'capabilities:read': { moduleCode: 'ORGANIZATION', scope: 'ORGANIZATION', risk: 'LOW', sensitivity: 'INTERNAL' },
} satisfies Record<Extract<Permission, `${'organization' | 'establishments' | 'memberships' | 'capabilities'}:${string}`>, PermissionDefinition>;

const productPermissions = {
  'parties:read': { moduleCode: 'CRM', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'PERSONAL' },
  'parties:write': { moduleCode: 'CRM', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'PERSONAL' },
  'catalog:read': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'LOW', sensitivity: 'INTERNAL' },
  'catalog:write': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'catalog:publication:manage': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'pricing:quote:create': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'pricing:quote:read': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'pricing:quote:revoke': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'pricing:price:publish': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'pricing:policy:manage': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'pricing:tax:manage': { moduleCode: 'CATALOG', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'inventory:read': { moduleCode: 'INVENTORY', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'CONFIDENTIAL' },
  'inventory:write': { moduleCode: 'INVENTORY', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'expenses:read': { moduleCode: 'EXPENSES', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'expenses:write': { moduleCode: 'EXPENSES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'cash:read': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'cash:write': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'pos:terminal:manage': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'pos:session:read': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'pos:session:open': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'pos:session:close': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'pos:sale:create': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'pos:tender:cash': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'pos:reports:read': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'pos:refund:request': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'pos:refund:approve': { moduleCode: 'CASH', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'crm:read': { moduleCode: 'CRM', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'PERSONAL' },
  'crm:write': { moduleCode: 'CRM', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'PERSONAL' },
  'network:discovery:read': { moduleCode: 'NETWORK_DISCOVERY', scope: 'PRODUCT', risk: 'LOW', sensitivity: 'INTERNAL' },
  'network:connections:read': { moduleCode: 'NETWORK_CONNECTIONS', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'CONFIDENTIAL' },
  'network:connections:write': { moduleCode: 'NETWORK_CONNECTIONS', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'network:inquiries:read': { moduleCode: 'NETWORK_INQUIRIES', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'PERSONAL' },
  'network:inquiries:write': { moduleCode: 'NETWORK_INQUIRIES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'PERSONAL' },
  'network:profile:read': { moduleCode: 'NETWORK_PROFILE', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'PERSONAL' },
  'network:profile:write': { moduleCode: 'NETWORK_PROFILE', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'PERSONAL' },
  'network:trust:read': { moduleCode: 'NETWORK_PROFILE', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'CONFIDENTIAL' },
  'sales:quotes:read': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'sales:quotes:write': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'sales:orders:read': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'sales:orders:write': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'sales:invoices:read': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'sales:invoices:write': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'sales:payments:read': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'sales:payments:write': { moduleCode: 'SALES', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'purchases:rfqs:read': { moduleCode: 'PURCHASES', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'purchases:rfqs:write': { moduleCode: 'PURCHASES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'purchases:orders:read': { moduleCode: 'PURCHASES', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'purchases:orders:write': { moduleCode: 'PURCHASES', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'purchases:receipts:read': { moduleCode: 'PURCHASES', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'FINANCIAL' },
  'purchases:receipts:write': { moduleCode: 'PURCHASES', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'projects:read': { moduleCode: 'PROJECTS', scope: 'PRODUCT', risk: 'LOW', sensitivity: 'CONFIDENTIAL' },
  'projects:write': { moduleCode: 'PROJECTS', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'CONFIDENTIAL' },
  'documents:read': { moduleCode: 'DOCUMENTS', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'documents:write': { moduleCode: 'DOCUMENTS', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'CONFIDENTIAL' },
  'billing:read': { moduleCode: 'BILLING', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'FINANCIAL' },
  'billing:write': { moduleCode: 'BILLING', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' },
  'intelligence:read': { moduleCode: 'INTELLIGENCE', scope: 'PRODUCT', risk: 'MEDIUM', sensitivity: 'CONFIDENTIAL' },
  'messaging:read': { moduleCode: 'MESSAGING', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'PERSONAL' },
  'messaging:write': { moduleCode: 'MESSAGING', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'PERSONAL' },
  'messaging:participants:write': { moduleCode: 'MESSAGING', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'PERSONAL' },
  'messaging:block:write': { moduleCode: 'MESSAGING', scope: 'PRODUCT', risk: 'HIGH', sensitivity: 'PERSONAL' },
} satisfies Record<Exclude<Permission, keyof typeof organizationPermissions>, PermissionDefinition>;

export const PERMISSION_REGISTRY: Readonly<Record<Permission, PermissionDefinition>> = {
  ...organizationPermissions,
  ...productPermissions,
};

export const PERMISSION_CODES = Object.freeze(Object.keys(PERMISSION_REGISTRY) as Permission[]);
