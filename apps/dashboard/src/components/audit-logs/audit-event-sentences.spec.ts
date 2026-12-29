import {
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type IAuditEvent,
  type IAuditEventResource,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { auditEventSentence } from './audit-log-format';

const sophia = {
  type: AuditActorTypeEnum.MEMBER,
  id: 'user-sophia',
  name: 'Sophia Williams',
  email: 'sophia@acme.com',
};
const ben = { type: AuditResourceTypeEnum.MEMBER, id: 'user-ben', name: 'Ben Carter' };
const welcome = { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', identifier: 'welcome', name: 'Welcome' };

function resource(type: AuditResourceTypeEnum, name: string, id = `${type}-1`): IAuditEventResource {
  return { type, id, name };
}

/** A workflow's step as a step resolver event lists it. */
function step(name: string) {
  const stepId = name.toLowerCase().replace(/ /g, '-');

  return { id: `${stepId}-1`, stepId, name };
}

function event(action: AuditActionEnum, patch: Partial<IAuditEvent> = {}): IAuditEvent {
  return {
    id: 'evt-1',
    action,
    occurredAt: '2026-12-04T10:00:00.000Z',
    organizationId: 'org-1',
    environment: { id: 'env-prod', name: 'Production' },
    actor: sophia,
    source: AuditSourceEnum.DASHBOARD,
    resource: welcome,
    changes: [],
    ...patch,
  };
}

/** An agent, and the MCP server and integration its events name in their details. */
const supportBot = {
  type: AuditResourceTypeEnum.AGENT,
  id: 'agent-1',
  identifier: 'support-bot',
  name: 'Support bot',
};
const linear = { mcpServer: { id: 'ams-1', identifier: 'linear', name: 'Linear' } };
const slack = { integration: { id: 'int-1', identifier: 'slack', name: 'Slack', providerId: 'slack' } };

const account = {
  resource: { ...ben, type: AuditResourceTypeEnum.ACCOUNT },
  actor: { ...sophia, id: 'user-ben', name: 'Ben Carter' },
};

/** Every action, as the drawer reads it after its actor. */
const SENTENCES: Array<[AuditActionEnum, Partial<IAuditEvent>, string]> = [
  [AuditActionEnum.USER_SIGNED_IN, account, 'Ben Carter signed in'],
  [AuditActionEnum.USER_SIGNED_OUT, account, 'Ben Carter signed out'],
  [AuditActionEnum.USER_SESSION_REVOKED, account, 'Ben Carter revoked a session'],
  [AuditActionEnum.USER_MFA_ENABLED, account, 'Ben Carter turned on two-factor authentication'],
  [AuditActionEnum.USER_MFA_DISABLED, account, 'Ben Carter turned off two-factor authentication'],
  [AuditActionEnum.USER_PASSWORD_CHANGED, account, 'Ben Carter changed their password'],
  [AuditActionEnum.USER_PASSWORD_RESET, account, 'Ben Carter reset their password'],
  [
    AuditActionEnum.USER_EMAIL_CHANGED,
    { ...account, changes: [{ field: 'email', before: 'ben@acme.com', after: 'ben@globex.com' }] },
    'Ben Carter changed their email to ben@globex.com',
  ],
  [AuditActionEnum.USER_DELETED, account, 'Ben Carter deleted their account'],
  [
    AuditActionEnum.MEMBER_INVITED,
    { resource: resource(AuditResourceTypeEnum.MEMBER, 'olivia@acme.com'), details: { role: 'org:admin' } },
    'Sophia Williams invited olivia@acme.com as Admin',
  ],
  [
    AuditActionEnum.MEMBER_INVITE_RESENT,
    { resource: resource(AuditResourceTypeEnum.MEMBER, 'olivia@acme.com') },
    'Sophia Williams resent the invitation to olivia@acme.com',
  ],
  [
    AuditActionEnum.MEMBER_INVITE_REVOKED,
    { resource: resource(AuditResourceTypeEnum.MEMBER, 'olivia@acme.com') },
    'Sophia Williams revoked the invitation to olivia@acme.com',
  ],
  [
    AuditActionEnum.MEMBER_JOINED,
    { resource: ben, actor: { ...sophia, id: 'user-ben', name: 'Ben Carter' } },
    'Ben Carter joined the organization',
  ],
  [AuditActionEnum.MEMBER_REMOVED, { resource: ben }, 'Sophia Williams removed Ben Carter from the organization'],
  [
    AuditActionEnum.MEMBER_ROLE_CHANGED,
    { resource: ben, changes: [{ field: 'role', before: 'org:viewer', after: 'org:admin' }] },
    'Sophia Williams changed the role of Ben Carter to Admin',
  ],
  [
    AuditActionEnum.API_KEY_CREATED,
    { resource: resource(AuditResourceTypeEnum.API_KEY, '…8f2a') },
    'Sophia Williams created the secret key …8f2a',
  ],
  [
    AuditActionEnum.API_KEY_DELETED,
    { resource: resource(AuditResourceTypeEnum.API_KEY, '…8f2a') },
    'Sophia Williams deleted the secret key …8f2a',
  ],
  [
    AuditActionEnum.API_KEY_REGENERATED,
    { resource: resource(AuditResourceTypeEnum.API_KEY, '…1a2b'), details: { replacedKeys: ['…8f2a'] } },
    'Sophia Williams regenerated the secret key …1a2b',
  ],
  [
    AuditActionEnum.CLI_LOGIN_APPROVED,
    { resource: resource(AuditResourceTypeEnum.CLI_LOGIN, 'MacBook-Pro'), details: { secretKey: '…8f2a' } },
    'Sophia Williams approved a CLI login on MacBook-Pro',
  ],
  [AuditActionEnum.WORKFLOW_CREATED, {}, 'Sophia Williams created Welcome'],
  [
    AuditActionEnum.WORKFLOW_UPDATED,
    { changes: [{ field: 'name', before: 'Hi', after: 'Welcome' }] },
    'Sophia Williams changed 1 field in Welcome',
  ],
  [AuditActionEnum.WORKFLOW_DELETED, {}, 'Sophia Williams deleted Welcome'],
  [
    AuditActionEnum.WORKFLOW_DUPLICATED,
    {
      resource: { ...welcome, id: 'wf-2', name: 'Welcome (Copy)' },
      details: { duplicatedFrom: { id: 'wf-1', name: 'Welcome' } },
    },
    'Sophia Williams duplicated Welcome as Welcome (Copy)',
  ],
  [
    AuditActionEnum.WORKFLOW_STATUS_CHANGED,
    { changes: [{ field: 'active', before: true, after: false }] },
    'Sophia Williams turned Welcome off',
  ],
  [
    AuditActionEnum.WORKFLOW_PUBLISHED,
    { details: { fromEnvironment: { id: 'env-dev', name: 'Development' } } },
    'Sophia Williams published Welcome from Development to Production',
  ],
  [AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED, {}, 'Sophia Williams updated the preferences of Welcome'],
  [
    AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED,
    { details: { stepResolverHash: 'k3j4h-2nm4p', steps: [step('Email step')] }, source: AuditSourceEnum.CLI },
    'Sophia Williams via CLI deployed the step resolver for Email step in Welcome',
  ],
  [
    AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED,
    {
      details: {
        stepResolverHash: 'k3j4h-2nm4p',
        steps: [step('Email step'), step('SMS step'), step('Push step')],
        skipped: [step('Chat step')],
      },
      source: AuditSourceEnum.CLI,
    },
    'Sophia Williams via CLI deployed the step resolver for 3 steps in Welcome',
  ],
  // The plan's limit skipped every step of this workflow.
  [
    AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED,
    {
      details: { stepResolverHash: 'k3j4h-2nm4p', steps: [], skipped: [step('Email step'), step('SMS step')] },
      source: AuditSourceEnum.CLI,
    },
    'Sophia Williams via CLI tried to deploy the step resolver for 2 steps in Welcome',
  ],
  [
    AuditActionEnum.WORKFLOW_STEP_RESOLVER_DISCONNECTED,
    { details: { stepResolverHash: 'k3j4h-2nm4p', steps: [step('Email step')] } },
    'Sophia Williams disconnected the step resolver from Email step in Welcome',
  ],
  [
    AuditActionEnum.LAYOUT_CREATED,
    { resource: resource(AuditResourceTypeEnum.LAYOUT, 'Brand') },
    'Sophia Williams created Brand',
  ],
  [
    AuditActionEnum.LAYOUT_UPDATED,
    { resource: resource(AuditResourceTypeEnum.LAYOUT, 'Brand') },
    'Sophia Williams updated Brand',
  ],
  [
    AuditActionEnum.LAYOUT_DELETED,
    { resource: resource(AuditResourceTypeEnum.LAYOUT, 'Brand') },
    'Sophia Williams deleted Brand',
  ],
  [
    AuditActionEnum.LAYOUT_DUPLICATED,
    { resource: resource(AuditResourceTypeEnum.LAYOUT, 'Brand copy'), details: { duplicatedFrom: 'Brand' } },
    'Sophia Williams duplicated Brand as Brand copy',
  ],
  [
    AuditActionEnum.LAYOUT_DEFAULT_SET,
    { resource: resource(AuditResourceTypeEnum.LAYOUT, 'Default Layout'), details: { previousDefaultLayout: 'Brand' } },
    'Sophia Williams set Default Layout as the default layout',
  ],
  [
    AuditActionEnum.TRANSLATION_GROUP_CREATED,
    { resource: resource(AuditResourceTypeEnum.TRANSLATION_GROUP, 'Welcome') },
    'Sophia Williams turned on translations for Welcome',
  ],
  [
    AuditActionEnum.TRANSLATION_GROUP_UPDATED,
    { resource: resource(AuditResourceTypeEnum.TRANSLATION_GROUP, 'Welcome') },
    'Sophia Williams updated the translations of Welcome',
  ],
  [
    AuditActionEnum.TRANSLATION_GROUP_DELETED,
    { resource: resource(AuditResourceTypeEnum.TRANSLATION_GROUP, 'Welcome') },
    'Sophia Williams deleted the translations of Welcome',
  ],
  [
    AuditActionEnum.TRANSLATION_CREATED,
    { resource: resource(AuditResourceTypeEnum.TRANSLATION, 'Welcome (de_DE)') },
    'Sophia Williams added the translation Welcome (de_DE)',
  ],
  [
    AuditActionEnum.TRANSLATION_UPDATED,
    { resource: resource(AuditResourceTypeEnum.TRANSLATION, 'Welcome (de_DE)') },
    'Sophia Williams updated the translation Welcome (de_DE)',
  ],
  [
    AuditActionEnum.TRANSLATION_DELETED,
    { resource: resource(AuditResourceTypeEnum.TRANSLATION, 'Welcome (de_DE)') },
    'Sophia Williams deleted the translation Welcome (de_DE)',
  ],
  [
    AuditActionEnum.TRANSLATION_IMPORTED,
    { resource: resource(AuditResourceTypeEnum.TRANSLATION_GROUP, 'Welcome') },
    'Sophia Williams imported translations into Welcome',
  ],
  [
    AuditActionEnum.TRANSLATION_DEFAULT_LOCALE_CHANGED,
    {
      resource: resource(AuditResourceTypeEnum.ORGANIZATION, 'Acme'),
      changes: [{ field: 'defaultLocale', before: 'en_US', after: 'de_DE' }],
    },
    'Sophia Williams changed the default locale to de_DE',
  ],
  [
    AuditActionEnum.ENVIRONMENT_CREATED,
    { resource: resource(AuditResourceTypeEnum.ENVIRONMENT, 'Staging') },
    'Sophia Williams created Staging',
  ],
  [
    AuditActionEnum.ENVIRONMENT_UPDATED,
    { resource: resource(AuditResourceTypeEnum.ENVIRONMENT, 'Staging') },
    'Sophia Williams updated Staging',
  ],
  [
    AuditActionEnum.ENVIRONMENT_DELETED,
    { resource: resource(AuditResourceTypeEnum.ENVIRONMENT, 'Staging') },
    'Sophia Williams deleted Staging',
  ],
  [
    AuditActionEnum.ENVIRONMENT_PUBLISHED,
    {
      resource: resource(AuditResourceTypeEnum.ENVIRONMENT, 'Production'),
      details: {
        fromEnvironment: { id: 'env-dev', name: 'Development' },
        published: [{ type: 'workflow', id: 'wf-2', identifier: 'welcome', name: 'Welcome', action: 'updated' }],
        publishedCount: 1,
      },
    },
    'Sophia Williams published changes from Development to Production',
  ],
  [
    AuditActionEnum.ENVIRONMENT_BRIDGE_URL_UPDATED,
    { resource: resource(AuditResourceTypeEnum.ENVIRONMENT, 'Development') },
    'Sophia Williams changed the bridge URL of Development',
  ],
  [
    AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED,
    { resource: resource(AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, 'PAYMENTS_KEY') },
    'Sophia Williams created PAYMENTS_KEY',
  ],
  [
    AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED,
    {
      resource: resource(AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, 'PAYMENTS_KEY'),
      changes: [{ field: 'key', before: 'A', after: 'B' }],
    },
    'Sophia Williams changed 1 field in PAYMENTS_KEY',
  ],
  [
    AuditActionEnum.ENVIRONMENT_VARIABLE_DELETED,
    { resource: resource(AuditResourceTypeEnum.ENVIRONMENT_VARIABLE, 'PAYMENTS_KEY') },
    'Sophia Williams deleted PAYMENTS_KEY',
  ],
  [
    AuditActionEnum.INTEGRATION_CREATED,
    { resource: resource(AuditResourceTypeEnum.INTEGRATION, 'SendGrid') },
    'Sophia Williams created SendGrid',
  ],
  [
    AuditActionEnum.INTEGRATION_UPDATED,
    { resource: resource(AuditResourceTypeEnum.INTEGRATION, 'SendGrid') },
    'Sophia Williams updated SendGrid',
  ],
  [
    AuditActionEnum.INTEGRATION_DELETED,
    { resource: resource(AuditResourceTypeEnum.INTEGRATION, 'SendGrid') },
    'Sophia Williams deleted SendGrid',
  ],
  [
    AuditActionEnum.INTEGRATION_PRIMARY_SET,
    {
      resource: resource(AuditResourceTypeEnum.INTEGRATION, 'SendGrid'),
      details: { providerId: 'sendgrid', channel: 'email', previousPrimary: { id: 'int-0', name: 'Mailgun' } },
    },
    'Sophia Williams made SendGrid the primary email integration',
  ],
  [
    AuditActionEnum.VERCEL_CONNECTED,
    {
      environment: undefined,
      resource: resource(AuditResourceTypeEnum.VERCEL_INTEGRATION, 'Vercel', 'icfg_1'),
      details: { configurationId: 'icfg_1', teamId: 'team_1' },
    },
    'Sophia Williams connected Vercel',
  ],
  [
    AuditActionEnum.VERCEL_PROJECTS_LINKED,
    {
      environment: undefined,
      resource: resource(AuditResourceTypeEnum.VERCEL_INTEGRATION, 'Vercel', 'icfg_1'),
      details: {
        linkedProjects: [{ id: 'prj_1', name: 'acme-web' }],
        environments: { 'env-dev': 'Development', 'env-prod': 'Production' },
      },
    },
    'Sophia Williams linked the Vercel project acme-web',
  ],
  [
    AuditActionEnum.VERCEL_PROJECTS_UNLINKED,
    {
      environment: undefined,
      resource: resource(AuditResourceTypeEnum.VERCEL_INTEGRATION, 'Vercel', 'icfg_1'),
      details: {
        unlinkedProjects: [{ id: 'prj_3', name: 'blog' }],
        environments: { 'env-dev': 'Development', 'env-prod': 'Production' },
      },
    },
    'Sophia Williams unlinked the Vercel project blog',
  ],
  [
    AuditActionEnum.VERCEL_DISCONNECTED,
    {
      environment: undefined,
      resource: resource(AuditResourceTypeEnum.VERCEL_INTEGRATION, 'Vercel', 'icfg_1'),
      details: { unlinkedProjects: [{ id: 'prj_1', name: 'acme-web' }] },
    },
    'Sophia Williams disconnected Vercel',
  ],
  [
    AuditActionEnum.WEBHOOK_ENDPOINT_CREATED,
    {
      resource: resource(AuditResourceTypeEnum.WEBHOOK_ENDPOINT, 'https://hooks.acme.com/novu'),
      actor: { type: AuditActorTypeEnum.UNKNOWN },
    },
    'Unknown created https://hooks.acme.com/novu',
  ],
  [
    AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
    { resource: resource(AuditResourceTypeEnum.WEBHOOK_ENDPOINT, 'https://hooks.acme.com/novu') },
    'Sophia Williams updated https://hooks.acme.com/novu',
  ],
  [
    AuditActionEnum.WEBHOOK_ENDPOINT_DELETED,
    { resource: resource(AuditResourceTypeEnum.WEBHOOK_ENDPOINT, 'https://hooks.acme.com/novu') },
    'Sophia Williams deleted https://hooks.acme.com/novu',
  ],
  [
    AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
    {
      resource: resource(AuditResourceTypeEnum.WEBHOOK_ENDPOINT, 'https://hooks.acme.com/novu'),
      actor: { type: AuditActorTypeEnum.SERVICE, id: 'svix', name: 'Svix' },
      source: AuditSourceEnum.SVIX,
    },
    'Svix disabled https://hooks.acme.com/novu',
  ],
  [
    AuditActionEnum.WEBHOOK_ENDPOINT_ENABLED,
    { resource: resource(AuditResourceTypeEnum.WEBHOOK_ENDPOINT, 'https://hooks.acme.com/novu') },
    'Sophia Williams enabled https://hooks.acme.com/novu',
  ],
  [
    AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
    { resource: resource(AuditResourceTypeEnum.WEBHOOK_ENDPOINT, 'https://hooks.acme.com/novu') },
    'Sophia Williams rotated the signing secret of https://hooks.acme.com/novu',
  ],
  [
    AuditActionEnum.DOMAIN_CREATED,
    { resource: resource(AuditResourceTypeEnum.DOMAIN, 'mail.acme.com') },
    'Sophia Williams added the domain mail.acme.com',
  ],
  [
    AuditActionEnum.DOMAIN_VERIFIED,
    { resource: resource(AuditResourceTypeEnum.DOMAIN, 'mail.acme.com') },
    'Sophia Williams verified the domain mail.acme.com',
  ],
  [
    AuditActionEnum.DOMAIN_UPDATED,
    { resource: resource(AuditResourceTypeEnum.DOMAIN, 'mail.acme.com') },
    'Sophia Williams updated the domain mail.acme.com',
  ],
  [
    AuditActionEnum.DOMAIN_DELETED,
    { resource: resource(AuditResourceTypeEnum.DOMAIN, 'mail.acme.com') },
    'Sophia Williams removed the domain mail.acme.com',
  ],
  [
    AuditActionEnum.DOMAIN_ROUTE_CREATED,
    { resource: resource(AuditResourceTypeEnum.DOMAIN_ROUTE, 'support@mail.acme.com') },
    'Sophia Williams added the route support@mail.acme.com',
  ],
  [
    AuditActionEnum.DOMAIN_ROUTE_UPDATED,
    { resource: resource(AuditResourceTypeEnum.DOMAIN_ROUTE, 'support@mail.acme.com') },
    'Sophia Williams updated the route support@mail.acme.com',
  ],
  [
    AuditActionEnum.DOMAIN_ROUTE_DELETED,
    { resource: resource(AuditResourceTypeEnum.DOMAIN_ROUTE, 'support@mail.acme.com') },
    'Sophia Williams removed the route support@mail.acme.com',
  ],
  [
    AuditActionEnum.AGENT_CREATED,
    { resource: resource(AuditResourceTypeEnum.AGENT, 'Support bot') },
    'Sophia Williams created Support bot',
  ],
  [
    AuditActionEnum.AGENT_UPDATED,
    { resource: resource(AuditResourceTypeEnum.AGENT, 'Support bot') },
    'Sophia Williams updated Support bot',
  ],
  [
    AuditActionEnum.AGENT_DELETED,
    { resource: resource(AuditResourceTypeEnum.AGENT, 'Support bot') },
    'Sophia Williams deleted Support bot',
  ],
  [
    AuditActionEnum.AGENT_BRIDGE_UPDATED,
    { resource: resource(AuditResourceTypeEnum.AGENT, 'Support bot') },
    'Sophia Williams changed the bridge of Support bot',
  ],
  [
    AuditActionEnum.AGENT_RUNTIME_UPDATED,
    { resource: resource(AuditResourceTypeEnum.AGENT, 'Support bot') },
    'Sophia Williams changed the runtime of Support bot',
  ],
  [
    AuditActionEnum.AGENT_MCP_SERVER_ADDED,
    { resource: supportBot, details: linear },
    'Sophia Williams added the MCP server Linear to Support bot',
  ],
  [
    AuditActionEnum.AGENT_MCP_SERVER_UPDATED,
    { resource: supportBot, details: linear },
    'Sophia Williams updated the MCP server Linear of Support bot',
  ],
  [
    AuditActionEnum.AGENT_MCP_SERVER_REMOVED,
    { resource: supportBot, details: linear },
    'Sophia Williams removed the MCP server Linear from Support bot',
  ],
  [
    AuditActionEnum.AGENT_INTEGRATION_ADDED,
    { resource: supportBot, details: slack },
    'Sophia Williams connected Slack to Support bot',
  ],
  [
    AuditActionEnum.AGENT_INTEGRATION_UPDATED,
    { resource: supportBot, details: slack },
    'Sophia Williams updated Slack on Support bot',
  ],
  [
    AuditActionEnum.AGENT_INTEGRATION_REMOVED,
    { resource: supportBot, details: slack },
    'Sophia Williams disconnected Slack from Support bot',
  ],
  [
    AuditActionEnum.ORGANIZATION_PLAN_CHANGED,
    {
      resource: resource(AuditResourceTypeEnum.ORGANIZATION, 'Acme'),
      actor: { type: AuditActorTypeEnum.SERVICE, id: 'stripe', name: 'Stripe' },
      source: AuditSourceEnum.STRIPE,
      environment: null,
      changes: [{ field: 'plan', before: 'business', after: 'enterprise' }],
    },
    'Stripe changed the plan to Enterprise',
  ],
  [
    AuditActionEnum.ORGANIZATION_USAGE_LIMIT_SET,
    {
      resource: resource(AuditResourceTypeEnum.ORGANIZATION, 'Acme'),
      environment: null,
      changes: [{ field: 'usageLimits.workflowRuns.onDemandLimit', before: null, after: 50_000 }],
    },
    'Sophia Williams changed the usage limits',
  ],
  [
    AuditActionEnum.ORGANIZATION_USAGE_LIMIT_REMOVED,
    {
      resource: resource(AuditResourceTypeEnum.ORGANIZATION, 'Acme'),
      environment: null,
      changes: [{ field: 'usageLimits.pauseAtLimit', before: true, after: false }],
    },
    'Sophia Williams removed the usage limits',
  ],
  [
    AuditActionEnum.ORGANIZATION_UPDATED,
    {
      resource: resource(AuditResourceTypeEnum.ORGANIZATION, 'Acme'),
      changes: [{ field: 'name', before: 'Acme', after: 'Acme Corp' }],
    },
    'Sophia Williams renamed the organization to Acme Corp',
  ],
];

describe('audit event sentences', () => {
  it('has a sentence for every action in the catalog', () => {
    expect(new Set(SENTENCES.map(([action]) => action))).toEqual(new Set(Object.values(AuditActionEnum)));
  });

  it.each(SENTENCES)('reads %s as plain English', (action, patch, sentence) => {
    expect(auditEventSentence(event(action, patch))).toBe(sentence);
  });

  it('names who acted however the change reached Novu', () => {
    const roleChange = {
      resource: ben,
      changes: [{ field: 'role', before: 'org:viewer', after: 'org:admin' }],
    };

    expect(
      auditEventSentence(
        event(AuditActionEnum.MEMBER_ROLE_CHANGED, { ...roleChange, actor: { type: AuditActorTypeEnum.UNKNOWN } })
      )
    ).toBe('Unknown changed the role of Ben Carter to Admin');
    expect(
      auditEventSentence(
        event(AuditActionEnum.MEMBER_ROLE_CHANGED, {
          ...roleChange,
          actor: { type: AuditActorTypeEnum.NOVU_SUPPORT, actingAs: { id: 'user-liam', name: 'Liam Chen' } },
        })
      )
    ).toBe('Novu support as Liam Chen changed the role of Ben Carter to Admin');
    expect(auditEventSentence(event(AuditActionEnum.WORKFLOW_DELETED, { source: AuditSourceEnum.COPILOT }))).toBe(
      'Sophia Williams via Copilot deleted Welcome'
    );
    expect(auditEventSentence(event(AuditActionEnum.WORKFLOW_DELETED, { source: AuditSourceEnum.MCP }))).toBe(
      'Sophia Williams via MCP deleted Welcome'
    );
    expect(
      auditEventSentence(
        event(AuditActionEnum.WORKFLOW_DELETED, {
          actor: { type: AuditActorTypeEnum.SECRET_KEY, id: 'a'.repeat(64), keyLast4: '8f2a' },
          source: AuditSourceEnum.API,
        })
      )
    ).toBe('Secret key …8f2a via API deleted Welcome');
    expect(
      auditEventSentence(
        event(AuditActionEnum.INTEGRATION_CREATED, {
          resource: resource(AuditResourceTypeEnum.INTEGRATION, 'Vercel'),
          actor: { type: AuditActorTypeEnum.SERVICE, id: 'vercel', name: 'Vercel' },
          source: AuditSourceEnum.VERCEL,
        })
      )
    ).toBe('Vercel created Vercel');
  });

  it('reads the other ways some actions are recorded', () => {
    expect(
      auditEventSentence(
        event(AuditActionEnum.TRANSLATION_IMPORTED, {
          resource: resource(AuditResourceTypeEnum.TRANSLATION, 'de_DE'),
          details: { resources: ['welcome', 'invoice-paid'] },
        })
      )
    ).toBe('Sophia Williams imported translations for de_DE');
    expect(
      auditEventSentence(
        event(AuditActionEnum.MEMBER_REMOVED, {
          resource: ben,
          actor: { ...sophia, id: 'user-ben', name: 'Ben Carter' },
        })
      )
    ).toBe('Ben Carter left the organization');
    expect(
      auditEventSentence(
        event(AuditActionEnum.MEMBER_JOINED, { resource: ben, actor: { type: AuditActorTypeEnum.UNKNOWN } })
      )
    ).toBe('Unknown added Ben Carter to the organization');
    expect(
      auditEventSentence(
        event(AuditActionEnum.WORKFLOW_PUBLISHED, { details: { fromEnvironment: 'Development', failed: true } })
      )
    ).toBe('Sophia Williams tried to publish Welcome from Development to Production');
    // Publishes recorded before the source environment kept its id name it as text.
    expect(
      auditEventSentence(
        event(AuditActionEnum.ENVIRONMENT_PUBLISHED, {
          resource: resource(AuditResourceTypeEnum.ENVIRONMENT, 'Production'),
          details: { fromEnvironment: 'Development', published: ['workflow updated: Welcome'] },
        })
      )
    ).toBe('Sophia Williams published changes from Development to Production');
    expect(
      auditEventSentence(
        event(AuditActionEnum.ORGANIZATION_PLAN_CHANGED, {
          resource: resource(AuditResourceTypeEnum.ORGANIZATION, 'Acme'),
          changes: [
            { field: 'isTrial', before: false, after: true },
            { field: 'plan', before: 'free', after: 'business' },
          ],
        })
      )
    ).toBe('Sophia Williams changed the plan to Team (trial)');

    const vercel = (action: AuditActionEnum, details: Record<string, unknown>) =>
      auditEventSentence(
        event(action, {
          environment: undefined,
          resource: resource(AuditResourceTypeEnum.VERCEL_INTEGRATION, 'Vercel', 'icfg_1'),
          details,
        })
      );

    expect(
      vercel(AuditActionEnum.VERCEL_PROJECTS_LINKED, {
        linkedProjects: [
          { id: 'prj_1', name: 'acme-web' },
          { id: 'prj_2', name: 'acme-docs' },
        ],
      })
    ).toBe('Sophia Williams linked 2 Vercel projects');
    expect(vercel(AuditActionEnum.VERCEL_PROJECTS_UNLINKED, { unlinkedProjects: [{ id: 'prj_3' }] })).toBe(
      'Sophia Williams unlinked the Vercel project prj_3'
    );
    expect(
      vercel(AuditActionEnum.VERCEL_PROJECTS_UNLINKED, {
        unlinkedProjects: [
          { id: 'prj_1', name: 'acme-web' },
          { id: 'prj_3', name: 'blog' },
        ],
      })
    ).toBe('Sophia Williams unlinked 2 Vercel projects');
    expect(vercel(AuditActionEnum.VERCEL_DISCONNECTED, {})).toBe('Sophia Williams disconnected Vercel');

    // An agent with no name is named by its identifier, as any resource is.
    expect(
      auditEventSentence(
        event(AuditActionEnum.AGENT_MCP_SERVER_ADDED, {
          resource: { ...supportBot, name: '' },
          details: linear,
        })
      )
    ).toBe('Sophia Williams added the MCP server Linear to support-bot');
    // An event that can't name the MCP server or integration, as when the integration is gone, still names the agent.
    expect(
      auditEventSentence(
        event(AuditActionEnum.AGENT_INTEGRATION_REMOVED, {
          resource: supportBot,
          details: { integration: { id: 'int-1' } },
        })
      )
    ).toBe('Sophia Williams disconnected an integration from Support bot');
    expect(auditEventSentence(event(AuditActionEnum.AGENT_MCP_SERVER_REMOVED, { resource: supportBot }))).toBe(
      'Sophia Williams removed an MCP server from Support bot'
    );
    expect(auditEventSentence(event(AuditActionEnum.AGENT_INTEGRATION_ADDED, { resource: supportBot }))).toBe(
      'Sophia Williams connected an integration to Support bot'
    );
  });

  it('reads a merged run of saves by how many saves it took', () => {
    expect(
      auditEventSentence(
        event(AuditActionEnum.WORKFLOW_UPDATED, {
          changes: [{ field: 'name', before: 'Hi', after: 'Welcome' }],
          run: {
            id: 'run-1',
            saves: 23,
            firstSaveAt: '2026-12-04T09:41:00.000Z',
            lastSaveAt: '2026-12-04T09:57:00.000Z',
          },
        })
      )
    ).toBe('Sophia Williams updated Welcome 23 times');
  });
});
