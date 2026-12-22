import {
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type IAuditEvent,
  MemberRoleEnum,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  AUDIT_ACTION_GROUP_LABELS,
  auditActionGroupOf,
  auditActorFilterValue,
  auditActorGoneLabelOf,
  auditResourceGoneLabelOf,
  describeAuditEvent,
  duplicatedFromOf,
  formatAuditAction,
  formatAuditActorDetail,
  formatAuditActorFilterLabel,
  formatAuditActorName,
  formatAuditChangedField,
  formatAuditDetailLabel,
  formatAuditDetailValue,
  formatAuditRecordedOn,
  formatAuditResourceType,
  formatAuditRole,
  formatAuditSignIn,
  formatAuditSourceDetail,
  isChangeLabelDetail,
  isOrganizationWide,
  parseAuditActorFilterValue,
  previousPrimaryOf,
  RESOURCE_DETAILS,
  summarizeUserAgent,
  touchedEnvironmentsOf,
} from './audit-log-format';

const workflow = { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', name: 'Payment failed' };

describe('audit log format', () => {
  it('reads every action as a sentence, with acronyms in capitals', () => {
    expect(formatAuditAction(AuditActionEnum.WORKFLOW_UPDATED)).toBe('Workflow updated');
    expect(formatAuditAction(AuditActionEnum.API_KEY_REGENERATED)).toBe('API key regenerated');
    expect(formatAuditAction(AuditActionEnum.USER_MFA_ENABLED)).toBe('User MFA enabled');
    expect(formatAuditAction(AuditActionEnum.ENVIRONMENT_BRIDGE_URL_UPDATED)).toBe('Environment bridge URL updated');
    expect(formatAuditAction(AuditActionEnum.AGENT_MCP_SERVER_ADDED)).toBe('Agent MCP server added');
    expect(auditActionGroupOf(AuditActionEnum.CLI_LOGIN_APPROVED)).toBe('API keys and CLI');
  });

  it("reads a workflow's preferences and step resolvers as workflow events, under Workflows", () => {
    expect(formatAuditAction(AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED)).toBe('Workflow preferences updated');
    expect(formatAuditAction(AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED)).toBe('Workflow step resolver deployed');
    expect(formatAuditAction(AuditActionEnum.WORKFLOW_STEP_RESOLVER_DISCONNECTED)).toBe(
      'Workflow step resolver disconnected'
    );
    expect(auditActionGroupOf(AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED)).toBe('Workflows');
  });

  it("lists the organization's plan and usage limit changes under Organization, with no Billing group", () => {
    expect(formatAuditAction(AuditActionEnum.ORGANIZATION_PLAN_CHANGED)).toBe('Organization plan changed');
    expect(formatAuditAction(AuditActionEnum.ORGANIZATION_USAGE_LIMIT_SET)).toBe('Organization usage limit set');
    expect(auditActionGroupOf(AuditActionEnum.ORGANIZATION_PLAN_CHANGED)).toBe('Organization');
    expect(auditActionGroupOf(AuditActionEnum.ORGANIZATION_USAGE_LIMIT_SET)).toBe('Organization');
    expect(auditActionGroupOf(AuditActionEnum.ORGANIZATION_USAGE_LIMIT_REMOVED)).toBe('Organization');
    expect(Object.values(AUDIT_ACTION_GROUP_LABELS)).not.toContain('Billing');
    expect(formatAuditResourceType(AuditResourceTypeEnum.ORGANIZATION)).toBe('Organization');
  });

  it('names a secret key by its last characters, and actors with no person by what they are', () => {
    expect(formatAuditActorName({ type: AuditActorTypeEnum.SECRET_KEY, id: 'hash', keyLast4: 'a1b2' })).toBe(
      'Secret key …a1b2'
    );
    expect(formatAuditActorName({ type: AuditActorTypeEnum.UNKNOWN })).toBe('Unknown');
    expect(formatAuditActorName({ type: AuditActorTypeEnum.SERVICE, id: 'stripe' })).toBe('Stripe');
    expect(formatAuditActorName({ type: AuditActorTypeEnum.MEMBER, id: 'u1', email: 'emma@acme.com' })).toBe(
      'emma@acme.com'
    );
  });

  it('says how a change arrived when it was not the dashboard, and who Novu support acted as', () => {
    const emma = { type: AuditActorTypeEnum.MEMBER, id: 'u1', name: 'Emma Wright' };

    expect(formatAuditActorDetail({ actor: emma, source: AuditSourceEnum.DASHBOARD })).toBeUndefined();
    expect(formatAuditActorDetail({ actor: emma, source: AuditSourceEnum.MCP })).toBe('via MCP');
    expect(
      formatAuditActorDetail({ actor: { type: AuditActorTypeEnum.UNKNOWN }, source: AuditSourceEnum.DASHBOARD })
    ).toBe('Not reported');
    expect(
      formatAuditActorDetail({
        actor: { type: AuditActorTypeEnum.NOVU_SUPPORT, id: 'staff', actingAs: { id: 'u1', name: 'Emma Wright' } },
        source: AuditSourceEnum.DASHBOARD,
      })
    ).toBe('as Emma Wright');
    expect(formatAuditSourceDetail({ actor: emma, source: AuditSourceEnum.COPILOT })).toBe(
      'Copilot, on behalf of Emma'
    );
  });

  it("names a chosen actor the period doesn't list without ever showing a secret key's hash", () => {
    const keyHash = 'a'.repeat(40) + '0123456789abcdef01234567';

    expect(formatAuditActorFilterLabel(`id:${keyHash}`)).toBe('Secret key');
    expect(formatAuditActorFilterLabel('type:unknown')).toBe('Unknown');
    expect(formatAuditActorFilterLabel('type:novu_support')).toBe('Novu support');
    expect(formatAuditActorFilterLabel('id:6751a0c2e9f04b0012345678')).toBe('6751a0c2e9f04b0012345678');
  });

  it('turns an actor into a filter value and back', () => {
    expect(parseAuditActorFilterValue(auditActorFilterValue({ type: AuditActorTypeEnum.MEMBER, id: 'u1' }))).toEqual({
      actorIds: ['u1'],
    });
    expect(parseAuditActorFilterValue(auditActorFilterValue({ type: AuditActorTypeEnum.UNKNOWN }))).toEqual({
      actorTypes: ['unknown'],
    });
    expect(parseAuditActorFilterValue(undefined)).toEqual({});
  });

  it('shortens a browser to its name, version and system, and keeps any other client as it is', () => {
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
      )
    ).toBe('Chrome 131 · macOS');
    expect(
      summarizeUserAgent(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'
      )
    ).toBe('Edge 131 · Windows');
    expect(summarizeUserAgent('novu-cli/2.4.0')).toBe('novu-cli/2.4.0');
  });

  it('opens the drawer with what happened to the resource', () => {
    const base: Pick<IAuditEvent, 'action' | 'resource' | 'changes' | 'run'> = {
      action: AuditActionEnum.WORKFLOW_UPDATED,
      resource: workflow,
      changes: [
        { field: 'name', before: 'A', after: 'B' },
        { field: 'tags', before: [], after: ['x'] },
      ],
    };

    expect(describeAuditEvent(base)).toEqual({ verb: 'changed 2 fields in', object: 'Payment failed' });
    expect(
      describeAuditEvent({
        ...base,
        run: { id: 'r', saves: 23, firstSaveAt: '2026-11-11T08:41:02Z', lastSaveAt: '2026-11-11T08:57:12Z' },
      })
    ).toEqual({ verb: 'updated', object: 'Payment failed', suffix: '23 times' });
    expect(describeAuditEvent({ ...base, action: AuditActionEnum.WORKFLOW_DELETED, changes: [] })).toEqual({
      verb: 'deleted',
      object: 'Payment failed',
    });
    expect(describeAuditEvent({ ...base, action: AuditActionEnum.MEMBER_ROLE_CHANGED, changes: [] }).verb).toBe(
      'changed the role of'
    );
  });

  it('lists a duplicated workflow under Workflows, and reads it as what was copied and the copy', () => {
    const copy = { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-2', name: 'Welcome (Copy)' };
    const duplicated = {
      action: AuditActionEnum.WORKFLOW_DUPLICATED,
      resource: copy,
      changes: [],
      details: { duplicatedFrom: { id: 'wf-1', name: 'Welcome' } },
    };

    expect(formatAuditAction(AuditActionEnum.WORKFLOW_DUPLICATED)).toBe('Workflow duplicated');
    expect(auditActionGroupOf(AuditActionEnum.WORKFLOW_DUPLICATED)).toBe('Workflows');
    expect(describeAuditEvent(duplicated)).toEqual({
      verb: 'duplicated',
      object: 'Welcome',
      suffix: 'as',
      resourceName: 'Welcome (Copy)',
    });
    expect(duplicatedFromOf(duplicated)).toEqual({ id: 'wf-1', name: 'Welcome' });
    // A layout's duplicate keeps the id and name it copied, so the drawer can link it.
    const layoutDuplicated = {
      action: AuditActionEnum.LAYOUT_DUPLICATED,
      resource: { type: AuditResourceTypeEnum.LAYOUT, id: 'l-2', name: 'Audit layout copy' },
      changes: [],
      details: { duplicatedFrom: { id: 'l-1', name: 'Audit layout' } },
    };
    expect(describeAuditEvent(layoutDuplicated)).toEqual({
      verb: 'duplicated',
      object: 'Audit layout',
      suffix: 'as',
      resourceName: 'Audit layout copy',
    });
    expect(duplicatedFromOf(layoutDuplicated)).toEqual({ id: 'l-1', name: 'Audit layout' });
    // One recorded before it kept the id names it alone, as plain text.
    expect(describeAuditEvent({ ...layoutDuplicated, details: { duplicatedFrom: 'Audit layout' } })).toEqual({
      verb: 'duplicated',
      object: 'Audit layout',
      suffix: 'as',
      resourceName: 'Audit layout copy',
    });
    expect(duplicatedFromOf({ details: { duplicatedFrom: 'Audit layout' } })).toEqual({ name: 'Audit layout' });
    expect(describeAuditEvent({ ...duplicated, details: undefined })).toEqual({
      verb: 'duplicated',
      object: 'Welcome (Copy)',
    });
    expect(duplicatedFromOf({ details: { duplicatedFrom: { id: 'wf-1' } } })).toBe(undefined);
  });

  it('names the resource last when the sentence ends with it, so the drawer can strike it out there', () => {
    const published = {
      action: AuditActionEnum.ENVIRONMENT_PUBLISHED,
      resource: { type: AuditResourceTypeEnum.ENVIRONMENT, id: 'env-prod', name: 'Production' },
      changes: [],
      details: { fromEnvironment: { id: 'env-dev', name: 'Development' } },
    };

    expect(describeAuditEvent(published)).toEqual({
      verb: 'published changes from',
      object: 'Development',
      suffix: 'to',
      resourceName: 'Production',
    });
    // Without where the changes came from, the environment is the object, as in most sentences.
    expect(describeAuditEvent({ ...published, details: undefined })).toEqual({
      verb: 'published changes to',
      object: 'Production',
    });

    // An agent's MCP server or integration is named first; the agent, the event's resource, ends the sentence.
    const mcpServerAdded = {
      action: AuditActionEnum.AGENT_MCP_SERVER_ADDED,
      resource: { type: AuditResourceTypeEnum.AGENT, id: 'agent-1', identifier: 'support-bot', name: 'Support bot' },
      changes: [],
      details: { mcpServer: { id: 'ams-1', identifier: 'linear', name: 'Linear' } },
    };

    expect(describeAuditEvent(mcpServerAdded)).toEqual({
      verb: 'added the MCP server',
      object: 'Linear',
      suffix: 'to',
      resourceName: 'Support bot',
    });
    expect(describeAuditEvent({ ...mcpServerAdded, details: undefined })).toEqual({
      verb: 'added an MCP server to',
      object: 'Support bot',
    });
  });

  it('labels the details the log keeps in words, and spells out any other key', () => {
    expect(formatAuditDetailLabel('sessionId')).toBe('Session');
    expect(formatAuditDetailLabel('previousDefaultLayout')).toBe('Previous default layout');
    expect(formatAuditDetailLabel('replacedKeys')).toBe('Replaced keys');
    expect(formatAuditDetailLabel('publishedCount')).toBe('Published items');
    expect(formatAuditDetailLabel('moreCount')).toBe('Not listed');
    expect(formatAuditDetailLabel('stepResolverHash')).toBe('Version');
    expect(formatAuditDetailLabel('endpointUrl')).toBe('Endpoint URL');
    expect(formatAuditDetailLabel('mcpServer')).toBe('MCP server');
    expect(formatAuditDetailLabel('integration')).toBe('Integration');
    expect(formatAuditDetailLabel('display_phone_number')).toBe('Display phone number');
  });

  it('shows detail values as text: lists joined, named things by name, objects one line per key, never JSON', () => {
    expect(formatAuditDetailValue('published', ['Welcome email', 'Password reset', 'and 4 more'])).toEqual([
      'Welcome email, Password reset, and 4 more',
    ]);
    expect(
      formatAuditDetailValue('published', [
        { type: 'workflow', id: 'wf-1', identifier: 'payment-failed', name: 'Payment Failed', action: 'updated' },
        { type: 'layout', id: 'layout-1', identifier: 'brand', name: 'Brand', action: 'created' },
        { type: 'agent', identifier: 'support-bot', name: 'Support bot', action: 'deleted' },
      ])
    ).toEqual(['Workflow updated: Payment Failed', 'Layout created: Brand', 'Agent deleted: Support bot']);
    expect(formatAuditDetailValue('fromEnvironment', { id: 'env-dev', name: 'Development' })).toEqual(['Development']);
    expect(formatAuditDetailValue('duplicatedFrom', { id: 'wf-1', name: 'Welcome' })).toEqual(['Welcome']);
    expect(
      formatAuditDetailValue('integration', { id: 'int-1', identifier: 'slack', name: 'Slack', providerId: 'slack' })
    ).toEqual(['Slack']);
    expect(formatAuditDetailValue('limits', { region: 'eu-central-1', retries: 3, strict: true })).toEqual([
      'Region: eu-central-1',
      'Retries: 3',
      'Strict: Yes',
    ]);
    expect(formatAuditDetailValue('role', 'org:admin')).toEqual(['Admin']);
    expect(formatAuditDetailValue('environments', { 'env-dev': 'Development', 'env-prod': 'Production' })).toEqual([
      'Development, Production',
    ]);
    expect(formatAuditDetailValue('linkedProjects', [{ id: 'prj_1', name: 'acme-web' }, { id: 'prj_2' }])).toEqual([
      'acme-web, prj_2',
    ]);
    expect(
      formatAuditDetailValue('steps', [
        { id: 'step-1', stepId: 'email-step', name: 'Email step' },
        { id: 'step-2', stepId: 'sms-step', name: 'SMS step' },
      ])
    ).toEqual(['Email step, SMS step']);
    expect(formatAuditDetailValue('skipped', [])).toEqual(['—']);
    expect(formatAuditDetailValue('nested', { a: { b: 1 } })).toEqual(['A: B: 1']);
  });

  it('names the integration a new primary replaced, and shows it in a row of its own', () => {
    expect(previousPrimaryOf({ details: { previousPrimary: { id: 'int-1', name: 'SendGrid first' } } })).toEqual({
      id: 'int-1',
      name: 'SendGrid first',
    });
    expect(previousPrimaryOf({ details: { providerId: 'sendgrid', channel: 'email' } })).toBe(undefined);
    expect(RESOURCE_DETAILS).toEqual(expect.arrayContaining(['previousPrimary', 'duplicatedFrom']));
  });

  it("reads the actor card's role, sign-in and where an event is recorded", () => {
    expect(formatAuditRole(MemberRoleEnum.ADMIN)).toBe('Admin');
    expect(formatAuditRole(MemberRoleEnum.AUTHOR)).toBe('Author');
    expect(formatAuditRole('org:billing_manager')).toBe('Billing manager');
    expect(formatAuditSignIn(AuditSourceEnum.DASHBOARD)).toBe('Dashboard session');
    expect(formatAuditSignIn(AuditSourceEnum.MCP)).toBe('OAuth token');
    expect(formatAuditSignIn(AuditSourceEnum.COPILOT)).toBe('Copilot session');
    expect(formatAuditSignIn(AuditSourceEnum.CLI)).toBe('CLI');
    expect(formatAuditRecordedOn({ environment: { id: 'env-1', name: 'Production' } })).toBe('Each environment');
    expect(formatAuditRecordedOn({ environment: null })).toBe('Organization');
  });

  it("names a variable's value by its environment, from the names the event keeps", () => {
    const variable = { type: AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, id: 'var-1', name: 'PAYMENTS_KEY' };
    const named = { resource: variable, details: { environments: { 'env-prod': 'Production' } } };

    expect(formatAuditChangedField({ field: 'values.env-prod' }, named)).toBe('Production value');
    // An older event names no environment: the id stays.
    expect(formatAuditChangedField({ field: 'values.env-prod' }, { resource: variable })).toBe('values.env-prod');
    expect(formatAuditChangedField({ field: 'key' }, named)).toBe('key');
    expect(formatAuditChangedField({ field: 'values.env-prod' }, { ...named, resource: workflow })).toBe(
      'values.env-prod'
    );
    expect(isChangeLabelDetail({ resource: variable }, 'environments')).toBe(true);
    expect(isChangeLabelDetail({ resource: workflow }, 'environments')).toBe(false);
  });

  it("keeps a workflow's step types out of its details: they only say which kind of step each change is in", () => {
    const variable = { type: AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, id: 'var-1', name: 'PAYMENTS_KEY' };

    expect(isChangeLabelDetail({ resource: workflow }, 'stepTypes')).toBe(true);
    expect(isChangeLabelDetail({ resource: workflow }, 'duplicatedFrom')).toBe(false);
    expect(isChangeLabelDetail({ resource: variable }, 'stepTypes')).toBe(false);
  });

  it('names the environments an organization-wide change touched, as the event names them, else as they are now', () => {
    const environments = [
      { _id: 'env-dev', name: 'Development' },
      { _id: 'env-prod', name: 'Production (renamed)' },
    ];

    expect(
      touchedEnvironmentsOf(
        { environmentIds: ['env-prod', 'env-dev'], details: { environments: { 'env-prod': 'Production' } } },
        environments
      )
    ).toEqual([
      { id: 'env-prod', name: 'Production' },
      { id: 'env-dev', name: 'Development' },
    ]);
    // An environment no longer there, and not named by the event, shows by its id.
    expect(touchedEnvironmentsOf({ environmentIds: ['env-gone'] }, environments)).toEqual([
      { id: 'env-gone', name: 'env-gone' },
    ]);
    expect(touchedEnvironmentsOf({}, environments)).toEqual([]);
  });

  it('calls an event organization-wide when it happened in no environment and touched none', () => {
    expect(isOrganizationWide({ environment: null })).toBe(true);
    expect(isOrganizationWide({ environment: null, environmentIds: [] })).toBe(true);
    expect(isOrganizationWide({ environment: null, environmentIds: ['env-prod'] })).toBe(false);
    expect(isOrganizationWide({ environment: { id: 'env-prod', name: 'Production' } })).toBe(false);
  });

  it('calls a resource that is gone deleted, and a person who left a former member', () => {
    expect(auditResourceGoneLabelOf({ type: AuditResourceTypeEnum.WORKFLOW, isDeleted: true })).toBe('Deleted');
    expect(auditResourceGoneLabelOf({ type: AuditResourceTypeEnum.MEMBER, isDeleted: true })).toBe('Former member');
    expect(auditResourceGoneLabelOf({ type: AuditResourceTypeEnum.ACCOUNT, isDeleted: true })).toBe('Former member');
    expect(auditResourceGoneLabelOf({ type: AuditResourceTypeEnum.WORKFLOW, isDeleted: false })).toBeUndefined();
    expect(auditResourceGoneLabelOf({ type: AuditResourceTypeEnum.WORKFLOW })).toBeUndefined();
  });

  it('calls a person who acted and has left since a former member, and says nothing of one who is still there', () => {
    expect(auditActorGoneLabelOf({ isFormerMember: true })).toBe('Former member');
    expect(auditActorGoneLabelOf({ isFormerMember: false })).toBeUndefined();
    expect(auditActorGoneLabelOf({})).toBeUndefined();
  });
});
