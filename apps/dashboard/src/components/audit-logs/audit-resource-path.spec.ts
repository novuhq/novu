import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { auditResourcePathOf, eventResourcePathOf, linkedPathOf, linkedResourcePathOf } from './audit-resource-path';

const ID = '6650f1c2a9b4e3d2c1b0a998';
const WORKFLOW = { type: AuditResourceTypeEnum.WORKFLOW, id: ID, identifier: 'payment-failed', name: 'Payment failed' };

describe('audit resource path', () => {
  it('opens a workflow or a layout by its id, in its environment', () => {
    expect(auditResourcePathOf(WORKFLOW, 'development')).toBe(`/env/development/workflows/${ID}`);
    expect(auditResourcePathOf({ type: AuditResourceTypeEnum.LAYOUT, id: ID, name: 'Brand' }, 'development')).toBe(
      `/env/development/layouts/${ID}`
    );
    // A layout named alone, as duplicates recorded before they kept the source's id name it, has no page to open.
    expect(auditResourcePathOf({ type: AuditResourceTypeEnum.LAYOUT, name: 'Brand' }, 'development')).toBeUndefined();
  });

  it('opens an agent by its identifier and a domain by its name, in their environment', () => {
    expect(
      auditResourcePathOf(
        { type: AuditResourceTypeEnum.AGENT, id: ID, identifier: 'support-agent', name: 'Support agent' },
        'production'
      )
    ).toBe('/env/production/agents/support-agent');
    expect(
      auditResourcePathOf({ type: AuditResourceTypeEnum.DOMAIN, id: ID, name: 'mail.acme.com' }, 'production')
    ).toBe('/env/production/domains/mail.acme.com');
  });

  it('opens an integration by its id from any environment', () => {
    expect(auditResourcePathOf({ type: AuditResourceTypeEnum.INTEGRATION, id: ID, name: 'SendGrid' }, undefined)).toBe(
      `/integrations/${ID}/update`
    );
  });

  it('has no page for a resource in an environment the dashboard does not have', () => {
    const resources = [
      WORKFLOW,
      { type: AuditResourceTypeEnum.LAYOUT, id: ID },
      { type: AuditResourceTypeEnum.AGENT, id: ID, identifier: 'support-agent' },
      { type: AuditResourceTypeEnum.DOMAIN, id: ID, name: 'mail.acme.com' },
    ];

    for (const resource of resources) {
      expect(auditResourcePathOf(resource, undefined)).toBeUndefined();
    }
  });

  it('has no page when the log lacks what the address needs', () => {
    const agentWithoutIdentifier = { type: AuditResourceTypeEnum.AGENT, id: ID, name: 'Support agent' };
    const domainWithoutName = { type: AuditResourceTypeEnum.DOMAIN, id: ID };
    const workflowWithoutId = { type: AuditResourceTypeEnum.WORKFLOW, name: 'Payment failed' };

    expect(auditResourcePathOf(agentWithoutIdentifier, 'development')).toBeUndefined();
    expect(auditResourcePathOf(domainWithoutName, 'development')).toBeUndefined();
    expect(auditResourcePathOf(workflowWithoutId, 'development')).toBeUndefined();
  });

  it('has no page for a kind of resource without one of its own', () => {
    const kinds = [
      AuditResourceTypeEnum.API_KEY,
      AuditResourceTypeEnum.WEBHOOK_ENDPOINT,
      AuditResourceTypeEnum.AGENT_INTEGRATION,
      AuditResourceTypeEnum.AGENT_MCP_SERVER,
      AuditResourceTypeEnum.ENVIRONMENT,
      AuditResourceTypeEnum.MEMBER,
    ];

    for (const type of kinds) {
      expect(auditResourcePathOf({ type, id: ID, identifier: 'x', name: 'x' }, 'development')).toBeUndefined();
    }
  });

  it('has no page for the event that deleted the resource', () => {
    const deleted = { action: AuditActionEnum.WORKFLOW_DELETED, resource: WORKFLOW };
    const updated = { action: AuditActionEnum.WORKFLOW_UPDATED, resource: WORKFLOW };

    expect(eventResourcePathOf(deleted, 'development')).toBeUndefined();
    expect(eventResourcePathOf(updated, 'development')).toBe(`/env/development/workflows/${ID}`);
  });

  it('links a page only once the log says the resource is still there', () => {
    const path = `/env/development/workflows/${ID}`;

    // Not while the log is asked, nor when it can't answer.
    expect(linkedPathOf(path, undefined)).toBeUndefined();
    expect(linkedPathOf(path, { isDeleted: true })).toBeUndefined();
    expect(linkedPathOf(path, { isDeleted: false })).toBe(path);
    expect(linkedPathOf(undefined, { isDeleted: false })).toBeUndefined();
  });

  it("links the event's resource from the start by the read API's mark, and waits for the summary only without it", () => {
    const path = `/env/development/workflows/${ID}`;

    expect(linkedResourcePathOf(path, { isDeleted: false })).toBe(path);
    expect(linkedResourcePathOf(path, { isDeleted: true, summary: { isDeleted: false } })).toBeUndefined();
    expect(linkedResourcePathOf(path, { summary: { isDeleted: false } })).toBe(path);
    expect(linkedResourcePathOf(path, {})).toBeUndefined();
    expect(linkedResourcePathOf(undefined, { isDeleted: false })).toBeUndefined();
  });
});
