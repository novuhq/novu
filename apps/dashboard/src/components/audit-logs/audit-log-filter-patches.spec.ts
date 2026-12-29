import { AuditActionEnum, AuditActorTypeEnum, AuditResourceTypeEnum, AuditSourceEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  auditHistoryIdOf,
  filterByActorOf,
  filterByEventOf,
  filterByIpOf,
  filterByScopeOf,
  filterBySourceOf,
} from './audit-log-filter-patches';

describe('audit log "Filter by…" actions', () => {
  it('sets one filter to the value the event shows', () => {
    expect(filterByActorOf({ actor: { type: AuditActorTypeEnum.MEMBER, id: 'user-1' } })).toEqual({
      actor: 'id:user-1',
    });
    expect(filterByActorOf({ actor: { type: AuditActorTypeEnum.UNKNOWN } })).toEqual({ actor: 'type:unknown' });
    expect(filterByEventOf({ action: AuditActionEnum.WORKFLOW_UPDATED })).toEqual({ actions: ['workflow.updated'] });
    expect(filterBySourceOf({ source: AuditSourceEnum.CLI })).toEqual({ sources: ['cli'] });
    expect(filterByIpOf({ ip: '203.0.113.42' })).toEqual({ ip: '203.0.113.42' });
    expect(filterByIpOf({})).toBeUndefined();
  });

  it("filters by the event's scope: the environment it was in, or Organization for an organization-wide one", () => {
    expect(filterByScopeOf({ environment: { id: 'env-prod', name: 'Production' } })).toEqual({
      environments: ['env-prod'],
    });
    expect(filterByScopeOf({ environment: null })).toEqual({ environments: ['organization'] });
    // A variable's values touched Production, but the change wasn't made in it.
    expect(filterByScopeOf({ environment: null, environmentIds: ['env-prod'] })).toBeUndefined();
  });

  it("finds a workflow's history by its identifier and any other resource's by its id", () => {
    expect(auditHistoryIdOf({ type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', identifier: 'payment-failed' })).toBe(
      'payment-failed'
    );
    expect(auditHistoryIdOf({ type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1' })).toBe('wf-1');
    expect(auditHistoryIdOf({ type: AuditResourceTypeEnum.LAYOUT, id: 'layout-1', identifier: 'default' })).toBe(
      'layout-1'
    );
  });
});
