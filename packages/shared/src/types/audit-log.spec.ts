import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTION_FILTER_VALUES,
  AUDIT_ACTION_GROUPS,
  AUDIT_ACTION_WILDCARDS,
  AuditActionEnum,
  AuditActionGroupEnum,
  auditActionPrefixOf,
  expandAuditActionFilter,
} from './audit-log';

describe('audit action kinds', () => {
  it('reads the kind from the part of the name before the dot', () => {
    expect(auditActionPrefixOf('integration.primary_set')).toBe('integration');
    expect(auditActionPrefixOf('environment_variable.created')).toBe('environment_variable');
  });

  it('has one wildcard per kind, and a filter takes actions and wildcards', () => {
    expect(AUDIT_ACTION_WILDCARDS).toContain('integration.*');
    expect(AUDIT_ACTION_WILDCARDS).toContain('vercel.*');
    expect(new Set(AUDIT_ACTION_WILDCARDS).size).toBe(AUDIT_ACTION_WILDCARDS.length);
    expect(AUDIT_ACTION_FILTER_VALUES).toContain(AuditActionEnum.WORKFLOW_UPDATED);
    expect(AUDIT_ACTION_FILTER_VALUES).toContain('workflow.*');
  });
});

describe('audit action filter expanded', () => {
  it('stands a wildcard for every action of its kind, and no other', () => {
    expect(expandAuditActionFilter(['domain_route.*'])).toEqual([
      AuditActionEnum.DOMAIN_ROUTE_CREATED,
      AuditActionEnum.DOMAIN_ROUTE_UPDATED,
      AuditActionEnum.DOMAIN_ROUTE_DELETED,
    ]);
    // `environment.*` is not `environment_variable.*`.
    expect(expandAuditActionFilter(['environment.*'])).not.toContain(AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED);
  });

  it('stands `workflow.*` for the whole Workflows group, preferences and step resolvers included', () => {
    expect(expandAuditActionFilter(['workflow.*'])).toEqual(AUDIT_ACTION_GROUPS[AuditActionGroupEnum.WORKFLOWS]);
    expect(expandAuditActionFilter(['workflow.*'])).toContain(AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED);
  });

  it("stands `organization.*` for the organization's plan and usage limits as well as its settings", () => {
    expect(expandAuditActionFilter(['organization.*'])).toEqual([
      AuditActionEnum.ORGANIZATION_UPDATED,
      AuditActionEnum.ORGANIZATION_PLAN_CHANGED,
      AuditActionEnum.ORGANIZATION_USAGE_LIMIT_SET,
      AuditActionEnum.ORGANIZATION_USAGE_LIMIT_REMOVED,
    ]);
    expect(AUDIT_ACTION_WILDCARDS).not.toContain('billing.*');
    expect(AUDIT_ACTION_WILDCARDS).not.toContain('usage_limit.*');
  });

  it('keeps single actions, and names each action once', () => {
    expect(
      expandAuditActionFilter([AuditActionEnum.VERCEL_CONNECTED, 'vercel.*', AuditActionEnum.MEMBER_INVITED])
    ).toEqual([
      ...Object.values(AuditActionEnum).filter((action) => action.startsWith('vercel.')),
      AuditActionEnum.MEMBER_INVITED,
    ]);
  });

  it('stands for nothing when a value is neither an action nor a kind', () => {
    expect(expandAuditActionFilter(['not.real', 'nothing.*'])).toEqual([]);
  });
});
