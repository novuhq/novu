import type { MemberRoleEnum } from '../entities/organization/member.enum';

/**
 * Every action the audit log records, written as a resource and a past-tense verb. A change to config or
 * access reports one of these through the audit hook; nothing else is recorded.
 */
export enum AuditActionEnum {
  USER_SIGNED_IN = 'user.signed_in',
  USER_SIGNED_OUT = 'user.signed_out',
  USER_SESSION_REVOKED = 'user.session_revoked',
  USER_MFA_ENABLED = 'user.mfa_enabled',
  USER_MFA_DISABLED = 'user.mfa_disabled',
  USER_PASSWORD_CHANGED = 'user.password_changed',
  USER_PASSWORD_RESET = 'user.password_reset',
  USER_EMAIL_CHANGED = 'user.email_changed',
  USER_DELETED = 'user.deleted',

  MEMBER_INVITED = 'member.invited',
  MEMBER_INVITE_RESENT = 'member.invite_resent',
  MEMBER_INVITE_REVOKED = 'member.invite_revoked',
  MEMBER_JOINED = 'member.joined',
  MEMBER_REMOVED = 'member.removed',
  MEMBER_ROLE_CHANGED = 'member.role_changed',

  API_KEY_CREATED = 'api_key.created',
  API_KEY_DELETED = 'api_key.deleted',
  API_KEY_REGENERATED = 'api_key.regenerated',
  CLI_LOGIN_APPROVED = 'cli_login.approved',

  WORKFLOW_CREATED = 'workflow.created',
  WORKFLOW_UPDATED = 'workflow.updated',
  WORKFLOW_DELETED = 'workflow.deleted',
  WORKFLOW_DUPLICATED = 'workflow.duplicated',
  WORKFLOW_STATUS_CHANGED = 'workflow.status_changed',
  WORKFLOW_PUBLISHED = 'workflow.published',
  WORKFLOW_PREFERENCES_UPDATED = 'workflow.preferences_updated',
  /**
   * A deploy put a step resolver on some of the workflow's steps: one event for each workflow it reached. `details`
   * hold the resolver's hash, the workflow's steps that run it now and any the plan's limit skipped.
   */
  WORKFLOW_STEP_RESOLVER_DEPLOYED = 'workflow.step_resolver_deployed',
  /** One of the workflow's steps stopped running its step resolver; `details` hold the step and the resolver's hash. */
  WORKFLOW_STEP_RESOLVER_DISCONNECTED = 'workflow.step_resolver_disconnected',

  LAYOUT_CREATED = 'layout.created',
  LAYOUT_UPDATED = 'layout.updated',
  LAYOUT_DELETED = 'layout.deleted',
  LAYOUT_DUPLICATED = 'layout.duplicated',
  LAYOUT_DEFAULT_SET = 'layout.default_set',

  TRANSLATION_GROUP_CREATED = 'translation_group.created',
  TRANSLATION_GROUP_UPDATED = 'translation_group.updated',
  TRANSLATION_GROUP_DELETED = 'translation_group.deleted',
  TRANSLATION_CREATED = 'translation.created',
  TRANSLATION_UPDATED = 'translation.updated',
  TRANSLATION_DELETED = 'translation.deleted',
  TRANSLATION_IMPORTED = 'translation.imported',
  TRANSLATION_DEFAULT_LOCALE_CHANGED = 'translation.default_locale_changed',

  ENVIRONMENT_CREATED = 'environment.created',
  ENVIRONMENT_UPDATED = 'environment.updated',
  ENVIRONMENT_DELETED = 'environment.deleted',
  ENVIRONMENT_PUBLISHED = 'environment.published',
  ENVIRONMENT_BRIDGE_URL_UPDATED = 'environment.bridge_url_updated',

  ENVIRONMENT_VARIABLE_CREATED = 'environment_variable.created',
  ENVIRONMENT_VARIABLE_UPDATED = 'environment_variable.updated',
  ENVIRONMENT_VARIABLE_DELETED = 'environment_variable.deleted',

  INTEGRATION_CREATED = 'integration.created',
  INTEGRATION_UPDATED = 'integration.updated',
  INTEGRATION_DELETED = 'integration.deleted',
  INTEGRATION_PRIMARY_SET = 'integration.primary_set',
  /** Novu stored the connection Vercel's OAuth gave it, for the Vercel configuration that was installed. */
  VERCEL_CONNECTED = 'vercel.connected',
  /** Vercel projects were linked to the organization: Novu wrote its environments' keys to each one. */
  VERCEL_PROJECTS_LINKED = 'vercel.projects_linked',
  /** Vercel projects were unlinked from the organization: Novu removed its keys from each one. */
  VERCEL_PROJECTS_UNLINKED = 'vercel.projects_unlinked',
  /** The organization's connection to Vercel was removed, after unlinking every project; pairs with `vercel.connected`. */
  VERCEL_DISCONNECTED = 'vercel.disconnected',

  WEBHOOK_ENDPOINT_CREATED = 'webhook_endpoint.created',
  WEBHOOK_ENDPOINT_UPDATED = 'webhook_endpoint.updated',
  WEBHOOK_ENDPOINT_DELETED = 'webhook_endpoint.deleted',
  WEBHOOK_ENDPOINT_DISABLED = 'webhook_endpoint.disabled',
  WEBHOOK_ENDPOINT_ENABLED = 'webhook_endpoint.enabled',
  /** The endpoint's signing secret was rotated. The event never holds the secret. */
  WEBHOOK_ENDPOINT_SECRET_ROTATED = 'webhook_endpoint.secret_rotated',

  DOMAIN_CREATED = 'domain.created',
  DOMAIN_VERIFIED = 'domain.verified',
  DOMAIN_UPDATED = 'domain.updated',
  DOMAIN_DELETED = 'domain.deleted',
  DOMAIN_ROUTE_CREATED = 'domain_route.created',
  DOMAIN_ROUTE_UPDATED = 'domain_route.updated',
  DOMAIN_ROUTE_DELETED = 'domain_route.deleted',

  AGENT_CREATED = 'agent.created',
  AGENT_UPDATED = 'agent.updated',
  AGENT_DELETED = 'agent.deleted',
  AGENT_BRIDGE_UPDATED = 'agent.bridge_updated',
  AGENT_RUNTIME_UPDATED = 'agent.runtime_updated',
  /*
   * An agent's MCP servers and integrations are parts of the agent, as steps are parts of a workflow: their events are
   * about the agent, and name the MCP server in `details.mcpServer` or the integration in `details.integration`.
   */
  AGENT_MCP_SERVER_ADDED = 'agent.mcp_server_added',
  AGENT_MCP_SERVER_UPDATED = 'agent.mcp_server_updated',
  AGENT_MCP_SERVER_REMOVED = 'agent.mcp_server_removed',
  AGENT_INTEGRATION_ADDED = 'agent.integration_added',
  AGENT_INTEGRATION_UPDATED = 'agent.integration_updated',
  AGENT_INTEGRATION_REMOVED = 'agent.integration_removed',

  ORGANIZATION_UPDATED = 'organization.updated',
  /** The organization's plan changed, such as from Team to Enterprise; `changes` hold the plan before and after. */
  ORGANIZATION_PLAN_CHANGED = 'organization.plan_changed',
  /** The organization's usage limits were set or changed; `changes` hold each limit before and after. */
  ORGANIZATION_USAGE_LIMIT_SET = 'organization.usage_limit_set',
  /** The organization's usage limits were removed; `changes` hold each limit it had and the default it went back to. */
  ORGANIZATION_USAGE_LIMIT_REMOVED = 'organization.usage_limit_removed',
}

/** The groups the dashboard's Event filter lists actions under. */
export enum AuditActionGroupEnum {
  SIGN_IN_AND_ACCOUNT = 'sign_in_and_account',
  MEMBERS_AND_ROLES = 'members_and_roles',
  API_KEYS_AND_CLI = 'api_keys_and_cli',
  WORKFLOWS = 'workflows',
  LAYOUTS = 'layouts',
  TRANSLATIONS = 'translations',
  ENVIRONMENTS = 'environments',
  ENVIRONMENT_VARIABLES = 'environment_variables',
  INTEGRATIONS = 'integrations',
  WEBHOOK_ENDPOINTS = 'webhook_endpoints',
  DOMAINS = 'domains',
  AGENTS = 'agents',
  ORGANIZATION = 'organization',
}

export const AUDIT_ACTION_GROUPS: Record<AuditActionGroupEnum, AuditActionEnum[]> = {
  [AuditActionGroupEnum.SIGN_IN_AND_ACCOUNT]: [
    AuditActionEnum.USER_SIGNED_IN,
    AuditActionEnum.USER_SIGNED_OUT,
    AuditActionEnum.USER_SESSION_REVOKED,
    AuditActionEnum.USER_MFA_ENABLED,
    AuditActionEnum.USER_MFA_DISABLED,
    AuditActionEnum.USER_PASSWORD_CHANGED,
    AuditActionEnum.USER_PASSWORD_RESET,
    AuditActionEnum.USER_EMAIL_CHANGED,
    AuditActionEnum.USER_DELETED,
  ],
  [AuditActionGroupEnum.MEMBERS_AND_ROLES]: [
    AuditActionEnum.MEMBER_INVITED,
    AuditActionEnum.MEMBER_INVITE_RESENT,
    AuditActionEnum.MEMBER_INVITE_REVOKED,
    AuditActionEnum.MEMBER_JOINED,
    AuditActionEnum.MEMBER_REMOVED,
    AuditActionEnum.MEMBER_ROLE_CHANGED,
  ],
  [AuditActionGroupEnum.API_KEYS_AND_CLI]: [
    AuditActionEnum.API_KEY_CREATED,
    AuditActionEnum.API_KEY_DELETED,
    AuditActionEnum.API_KEY_REGENERATED,
    AuditActionEnum.CLI_LOGIN_APPROVED,
  ],
  [AuditActionGroupEnum.WORKFLOWS]: [
    AuditActionEnum.WORKFLOW_CREATED,
    AuditActionEnum.WORKFLOW_UPDATED,
    AuditActionEnum.WORKFLOW_DELETED,
    AuditActionEnum.WORKFLOW_DUPLICATED,
    AuditActionEnum.WORKFLOW_STATUS_CHANGED,
    AuditActionEnum.WORKFLOW_PUBLISHED,
    AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED,
    AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED,
    AuditActionEnum.WORKFLOW_STEP_RESOLVER_DISCONNECTED,
  ],
  [AuditActionGroupEnum.LAYOUTS]: [
    AuditActionEnum.LAYOUT_CREATED,
    AuditActionEnum.LAYOUT_UPDATED,
    AuditActionEnum.LAYOUT_DELETED,
    AuditActionEnum.LAYOUT_DUPLICATED,
    AuditActionEnum.LAYOUT_DEFAULT_SET,
  ],
  [AuditActionGroupEnum.TRANSLATIONS]: [
    AuditActionEnum.TRANSLATION_GROUP_CREATED,
    AuditActionEnum.TRANSLATION_GROUP_UPDATED,
    AuditActionEnum.TRANSLATION_GROUP_DELETED,
    AuditActionEnum.TRANSLATION_CREATED,
    AuditActionEnum.TRANSLATION_UPDATED,
    AuditActionEnum.TRANSLATION_DELETED,
    AuditActionEnum.TRANSLATION_IMPORTED,
    AuditActionEnum.TRANSLATION_DEFAULT_LOCALE_CHANGED,
  ],
  [AuditActionGroupEnum.ENVIRONMENTS]: [
    AuditActionEnum.ENVIRONMENT_CREATED,
    AuditActionEnum.ENVIRONMENT_UPDATED,
    AuditActionEnum.ENVIRONMENT_DELETED,
    AuditActionEnum.ENVIRONMENT_PUBLISHED,
    AuditActionEnum.ENVIRONMENT_BRIDGE_URL_UPDATED,
  ],
  [AuditActionGroupEnum.ENVIRONMENT_VARIABLES]: [
    AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED,
    AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED,
    AuditActionEnum.ENVIRONMENT_VARIABLE_DELETED,
  ],
  [AuditActionGroupEnum.INTEGRATIONS]: [
    AuditActionEnum.INTEGRATION_CREATED,
    AuditActionEnum.INTEGRATION_UPDATED,
    AuditActionEnum.INTEGRATION_DELETED,
    AuditActionEnum.INTEGRATION_PRIMARY_SET,
    AuditActionEnum.VERCEL_CONNECTED,
    AuditActionEnum.VERCEL_PROJECTS_LINKED,
    AuditActionEnum.VERCEL_PROJECTS_UNLINKED,
    AuditActionEnum.VERCEL_DISCONNECTED,
  ],
  [AuditActionGroupEnum.WEBHOOK_ENDPOINTS]: [
    AuditActionEnum.WEBHOOK_ENDPOINT_CREATED,
    AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
    AuditActionEnum.WEBHOOK_ENDPOINT_DELETED,
    AuditActionEnum.WEBHOOK_ENDPOINT_DISABLED,
    AuditActionEnum.WEBHOOK_ENDPOINT_ENABLED,
    AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED,
  ],
  [AuditActionGroupEnum.DOMAINS]: [
    AuditActionEnum.DOMAIN_CREATED,
    AuditActionEnum.DOMAIN_VERIFIED,
    AuditActionEnum.DOMAIN_UPDATED,
    AuditActionEnum.DOMAIN_DELETED,
    AuditActionEnum.DOMAIN_ROUTE_CREATED,
    AuditActionEnum.DOMAIN_ROUTE_UPDATED,
    AuditActionEnum.DOMAIN_ROUTE_DELETED,
  ],
  [AuditActionGroupEnum.AGENTS]: [
    AuditActionEnum.AGENT_CREATED,
    AuditActionEnum.AGENT_UPDATED,
    AuditActionEnum.AGENT_DELETED,
    AuditActionEnum.AGENT_BRIDGE_UPDATED,
    AuditActionEnum.AGENT_RUNTIME_UPDATED,
    AuditActionEnum.AGENT_MCP_SERVER_ADDED,
    AuditActionEnum.AGENT_MCP_SERVER_UPDATED,
    AuditActionEnum.AGENT_MCP_SERVER_REMOVED,
    AuditActionEnum.AGENT_INTEGRATION_ADDED,
    AuditActionEnum.AGENT_INTEGRATION_UPDATED,
    AuditActionEnum.AGENT_INTEGRATION_REMOVED,
  ],
  [AuditActionGroupEnum.ORGANIZATION]: [
    AuditActionEnum.ORGANIZATION_UPDATED,
    AuditActionEnum.ORGANIZATION_PLAN_CHANGED,
    AuditActionEnum.ORGANIZATION_USAGE_LIMIT_SET,
    AuditActionEnum.ORGANIZATION_USAGE_LIMIT_REMOVED,
  ],
};

/** How a filter names every action of one kind: the kind, then this, such as `integration.*`. */
export const AUDIT_ACTION_WILDCARD_SUFFIX = '.*';

/** The kind of resource an action is about: the part of its name before the dot, such as `integration`. */
export function auditActionPrefixOf(action: string): string {
  const dot = action.indexOf('.');

  return dot < 0 ? action : action.slice(0, dot);
}

/**
 * Every action of one kind as a filter value: `integration.*`. A filter that holds it takes in actions of that kind
 * added later, so a saved link or a script's query stays complete.
 */
export function auditActionWildcardOf(prefix: string): string {
  return `${prefix}${AUDIT_ACTION_WILDCARD_SUFFIX}`;
}

/** One `<kind>.*` for each kind of action the log records. */
export const AUDIT_ACTION_WILDCARDS: string[] = [
  ...new Set(Object.values(AuditActionEnum).map((action) => auditActionWildcardOf(auditActionPrefixOf(action)))),
];

/** What an Event filter can hold: an action, or every action of one kind. */
export const AUDIT_ACTION_FILTER_VALUES: string[] = [...Object.values(AuditActionEnum), ...AUDIT_ACTION_WILDCARDS];

/**
 * The actions an Event filter's values stand for, each once: an action itself, and for `<kind>.*` every action of that
 * kind. A value that is neither stands for nothing.
 */
export function expandAuditActionFilter(values: string[]): AuditActionEnum[] {
  const actions = Object.values(AuditActionEnum);
  const expanded = values.flatMap((value) => {
    if (value.endsWith(AUDIT_ACTION_WILDCARD_SUFFIX)) {
      const prefix = value.slice(0, -AUDIT_ACTION_WILDCARD_SUFFIX.length);

      return actions.filter((action) => auditActionPrefixOf(action) === prefix);
    }

    return actions.filter((action) => action === value);
  });

  return [...new Set(expanded)];
}

/** Who an audit event is attributed to. */
export enum AuditActorTypeEnum {
  /** A person, signed in to the dashboard, MCP or the Copilot. */
  MEMBER = 'member',
  /** The secret key a request was made with, never the person who created it. */
  SECRET_KEY = 'secret_key',
  /** A service that changed config with no person involved, such as Vercel, Stripe or Svix. */
  SERVICE = 'service',
  /** A person made the change, but Novu isn't told who. */
  UNKNOWN = 'unknown',
  /** Novu staff, signed in as a member through Clerk's impersonation. */
  NOVU_SUPPORT = 'novu_support',
}

/** How a change reached Novu. */
export enum AuditSourceEnum {
  DASHBOARD = 'dashboard',
  MCP = 'mcp',
  COPILOT = 'copilot',
  CLI = 'cli',
  API = 'api',
  VERCEL = 'vercel',
  STRIPE = 'stripe',
  SVIX = 'svix',
}

/** What an audit event is about. */
export enum AuditResourceTypeEnum {
  ACCOUNT = 'account',
  MEMBER = 'member',
  API_KEY = 'api_key',
  CLI_LOGIN = 'cli_login',
  WORKFLOW = 'workflow',
  LAYOUT = 'layout',
  TRANSLATION_GROUP = 'translation_group',
  TRANSLATION = 'translation',
  ENVIRONMENT = 'environment',
  ENVIRONMENT_VARIABLE = 'environment_variable',
  INTEGRATION = 'integration',
  /** The organization's connection to Vercel, by the id of the Vercel configuration it was installed with. */
  VERCEL_INTEGRATION = 'vercel_integration',
  WEBHOOK_ENDPOINT = 'webhook_endpoint',
  DOMAIN = 'domain',
  DOMAIN_ROUTE = 'domain_route',
  AGENT = 'agent',
  /** The organization itself, and its settings, plan and usage limits. */
  ORGANIZATION = 'organization',
}

/** A person an audit event names, as they were at the time. */
export interface IAuditEventPerson {
  id: string;
  name?: string;
  email?: string;
}

/** Who an audit event names as its actor, as they were at the time. */
export interface IAuditEventActor {
  type: AuditActorTypeEnum;
  /** User id, a secret key's hash, or Novu support's Clerk id. */
  id?: string;
  /** A person's name, or a service's, such as `Vercel`. */
  name?: string;
  email?: string;
  /** A person's role in the organization when they acted. */
  role?: MemberRoleEnum;
  /** A person's photo when they acted. */
  imageUrl?: string;
  /** Last four characters of a secret key, shown as `Secret key …a1b2`. */
  keyLast4?: string;
  /** Who created the secret key a request was made with; the key stays the actor. */
  createdBy?: IAuditEventPerson;
  /** The member whose account Novu support was signed in as, with that member's role. */
  actingAs?: IAuditEventPerson & { role?: MemberRoleEnum };
  /**
   * Read API only: whether the person has left the organization since, checked when the log is read. Left out when it
   * couldn't be checked, and never in audit webhooks.
   */
  isFormerMember?: boolean;
}

/** What an audit event is about, named as it was at the time. */
export interface IAuditEventResource {
  type: AuditResourceTypeEnum;
  id: string;
  /** The identifier people know it by, such as a workflow's `payment-failed`. */
  identifier?: string;
  name?: string;
  /**
   * Read API only: whether the resource is gone since, checked when the log is read; for a member or an account,
   * whether the person has left the organization. Left out when it couldn't be checked, and never in audit webhooks.
   */
  isDeleted?: boolean;
}

/**
 * A field an update gave a new value, or a create its first one. A secret carries no values, only that it changed.
 */
export interface IAuditEventChange {
  /**
   * Path of the field; list items are named by their id, such as `steps.<stepId>.controls.subject`. A key containing a
   * dot, a bracket or a quote appears in brackets as a JSON string, such as `data["user.email"]`.
   */
  field: string;
  before?: unknown;
  after?: unknown;
  secret?: true;
  /** A value longer than 4,000 characters is cut to them. */
  truncated?: true;
  /**
   * The save changed more than its values can hold (128 KB), so this field keeps only its name: it changed, and the
   * values are not kept.
   */
  omitted?: true;
}

/** How long an audit event is kept. A merged update counts from its last save. */
export const AUDIT_EVENT_RETENTION_MONTHS = 12;

/**
 * The CLI and MCP server name themselves in the `Novu-User-Agent` header, such as `novu-cli/2.4.0` or
 * `novu-mcp/1.3.0`, so their changes show them as the source. Without it, a change made with a secret key
 * shows the API as its source.
 */
export const AUDIT_CLI_USER_AGENT_PREFIX = 'novu-cli/';
export const AUDIT_MCP_USER_AGENT_PREFIX = 'novu-mcp/';

/**
 * A run of one actor's saves to one workflow or one locale's translation, through one source and from one IP address,
 * shown in the audit log as one merged update. A row holds at most 50 saves or 1 MB of them; the next save starts a new row.
 */
export interface IAuditEventRun {
  id: string;
  /** How many saves the run has had so far. */
  saves: number;
  firstSaveAt: string;
  lastSaveAt: string;
}

/** One save of a merged update: an audit event of its own, kept inside the row with its own changes. */
export interface IAuditEventSave {
  /** The save's own id, which its audit webhook carries; `GET /v2/audit-logs/:eventId` finds this row by it. */
  id: string;
  occurredAt: string;
  changes: IAuditEventChange[];
  ip?: string;
  userAgent?: string;
}

/**
 * One row of the audit log as the list returns it: who did what to which resource, when, from where and through what.
 * It leaves out what changed, which can be large; `GET /v2/audit-logs/:eventId` returns the whole event.
 */
export interface IAuditEventSummary {
  id: string;
  action: AuditActionEnum;
  /** When the change happened; for a merged update, its first save, which stays its place in the log. */
  occurredAt: string;
  organizationId: string;
  /** The environment the change was made in, named as it was then; `null` for organization-wide events. */
  environment: { id: string; name?: string } | null;
  /**
   * The environments an organization-wide change touched, such as those whose value of a variable it changed, named in
   * `details.environments`. The Environment filter finds the event under each of them.
   */
  environmentIds?: string[];
  actor: IAuditEventActor;
  source: AuditSourceEnum;
  resource: IAuditEventResource;
  details?: Record<string, unknown>;
  /** For a merged update, the run of saves it stands for. */
  run?: IAuditEventRun;
  ip?: string;
  userAgent?: string;
}

/**
 * One audit event, whole, as `GET /v2/audit-logs/:eventId` returns it and an audit webhook carries it. A merged update
 * stands for its run: `occurredAt` is its first save, `changes` the run's net change and `saves` each save. Each save
 * is also sent as an audit webhook of its own, right away, with its own id and changes and the run it belongs to; that
 * id reads back the merged update that holds it.
 */
export interface IAuditEvent extends IAuditEventSummary {
  /**
   * What changed. For a merged update, the net change across the run's saves: each field as it was before the first
   * save and as it is after the last. A field that ends where it started drops out, though each save still shows it.
   * Saves that overlap can each start from the same value, so read the resource itself for its current state.
   */
  changes: IAuditEventChange[];
  /**
   * For a merged update, each of its saves, in the order they were made. Merged updates recorded before saves were
   * kept have only their net change.
   */
  saves?: IAuditEventSave[];
}

/** A page of the audit log, newest first. Each row is a summary, without its changes. */
export interface IAuditEventsPage {
  data: IAuditEventSummary[];
  /** The cursor of the next, older page; `null` on the last page. */
  next: string | null;
  /** The cursor of the previous, newer page; `null` on the first page. */
  previous: string | null;
  /** How many events match the filters, the same on every page (up to 50,000). */
  totalCount: number;
  /** Whether more than 50,000 events match. */
  totalCountCapped: boolean;
}

/**
 * What the audit log knows about one resource, for the dashboard's resource card. A workflow is matched by its
 * identifier too, so its changes in every environment count.
 */
export interface IAuditResourceSummary {
  /** The environments its changes were made in, most recently changed first; empty for organization-wide resources. */
  environments: Array<{ id: string; name?: string }>;
  /** When it last changed, in any of those environments. */
  lastChangedAt: string;
  /** Whether the newest change to this resource, by its id, deleted it. */
  isDeleted: boolean;
}

/** Someone who acted in the audit log, as the Actor filter lists them, named as in their latest event. */
export interface IAuditActorSummary {
  type: AuditActorTypeEnum;
  id?: string;
  name?: string;
  email?: string;
  keyLast4?: string;
  lastSeenAt: string;
}
