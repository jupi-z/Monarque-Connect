import { describe, expect, it } from 'vitest';
import { rolePermissions } from '../../src/tenancy/authorization.service.js';
import { PERMISSION_CODES, PERMISSION_REGISTRY } from '../../src/tenancy/permission-registry.js';

describe('permission registry', () => {
  it('defines risk, sensitivity, module and scope for every legacy permission', () => {
    const assignedPermissions = new Set(Object.values(rolePermissions).flat());
    expect(new Set(PERMISSION_CODES)).toEqual(assignedPermissions);

    for (const definition of Object.values(PERMISSION_REGISTRY)) {
      expect(definition.moduleCode.trim()).not.toBe('');
      expect(['ORGANIZATION', 'PRODUCT']).toContain(definition.scope);
      expect(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).toContain(definition.risk);
      expect(['INTERNAL', 'PERSONAL', 'CONFIDENTIAL', 'FINANCIAL']).toContain(definition.sensitivity);
    }
  });

  it('keeps governance permissions organization-scoped and product capabilities explicit', () => {
    expect(PERMISSION_REGISTRY['memberships:write']).toMatchObject({ moduleCode: 'ACCESS_CONTROL', scope: 'ORGANIZATION', risk: 'CRITICAL' });
    expect(PERMISSION_REGISTRY['pos:refund:approve']).toMatchObject({ moduleCode: 'CASH', scope: 'PRODUCT', risk: 'CRITICAL', sensitivity: 'FINANCIAL' });
    expect(PERMISSION_REGISTRY['network:connections:write']).toMatchObject({ moduleCode: 'NETWORK_CONNECTIONS', scope: 'PRODUCT' });
  });
});
