import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTION_FILTER_VALUES,
  AUDIT_ACTION_WILDCARDS,
  AuditActionEnum,
  auditActionPrefixOf,
  expandAuditActionFilter,
} from './audit-log';

describe('audit action kinds', () => {
  it('reads the kind from the part of the name before the dot', () => {
    expect(auditActionPrefixOf('integration.primary_set')).toBe('integration');
    expect(auditActionPrefixOf('workflow_preferences.updated')).toBe('workflow_preferences');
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
    // `workflow.*` is not `workflow_preferences.*`.
    expect(expandAuditActionFilter(['workflow.*'])).not.toContain(AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED);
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
