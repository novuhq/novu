import {
  AUDIT_ACTION_GROUPS,
  AuditActionEnum,
  AuditActionGroupEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type IAuditActorSummary,
  type IAuditEvent,
  type IAuditEventActor,
  type IAuditEventChange,
  type IEnvironment,
  MemberRoleEnum,
} from '@novu/shared';

/** Words the dashboard writes in capitals wherever they appear in an action. */
const ACRONYMS: Record<string, string> = { api: 'API', cli: 'CLI', mcp: 'MCP', mfa: 'MFA', url: 'URL', id: 'ID' };

function words(value: string): string[] {
  return value.split(/[._]/).filter(Boolean);
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function spell(word: string): string {
  return ACRONYMS[word] ?? word;
}

/** `workflow.updated` reads "Workflow updated"; `api_key.regenerated`, "API key regenerated". */
export function formatAuditAction(action: string): string {
  return capitalize(words(action).map(spell).join(' '));
}

export const AUDIT_ACTION_GROUP_LABELS: Record<AuditActionGroupEnum, string> = {
  [AuditActionGroupEnum.SIGN_IN_AND_ACCOUNT]: 'Sign-in and account',
  [AuditActionGroupEnum.MEMBERS_AND_ROLES]: 'Members and roles',
  [AuditActionGroupEnum.API_KEYS_AND_CLI]: 'API keys and CLI',
  [AuditActionGroupEnum.WORKFLOWS]: 'Workflows',
  [AuditActionGroupEnum.LAYOUTS]: 'Layouts',
  [AuditActionGroupEnum.TRANSLATIONS]: 'Translations',
  [AuditActionGroupEnum.ENVIRONMENTS]: 'Environments',
  [AuditActionGroupEnum.ENVIRONMENT_VARIABLES]: 'Environment variables',
  [AuditActionGroupEnum.INTEGRATIONS]: 'Integrations',
  [AuditActionGroupEnum.WEBHOOK_ENDPOINTS]: 'Webhook endpoints',
  [AuditActionGroupEnum.DOMAINS]: 'Domains',
  [AuditActionGroupEnum.AGENTS]: 'Agents',
  [AuditActionGroupEnum.BILLING]: 'Billing',
  [AuditActionGroupEnum.ORGANIZATION]: 'Organization',
};

/** The group an action sits under in the Event filter, such as "API keys and CLI" for `api_key.created`. */
export function auditActionGroupOf(action: string): string | undefined {
  const group = (Object.keys(AUDIT_ACTION_GROUPS) as AuditActionGroupEnum[]).find((key) =>
    AUDIT_ACTION_GROUPS[key].includes(action as AuditActionEnum)
  );

  return group ? AUDIT_ACTION_GROUP_LABELS[group] : undefined;
}

export const AUDIT_SOURCE_LABELS: Record<AuditSourceEnum, string> = {
  [AuditSourceEnum.DASHBOARD]: 'Dashboard',
  [AuditSourceEnum.MCP]: 'MCP',
  [AuditSourceEnum.COPILOT]: 'Copilot',
  [AuditSourceEnum.CLI]: 'CLI',
  [AuditSourceEnum.API]: 'API',
  [AuditSourceEnum.VERCEL]: 'Vercel',
  [AuditSourceEnum.STRIPE]: 'Stripe',
  [AuditSourceEnum.SVIX]: 'Svix',
};

export function formatAuditSource(source: string): string {
  return AUDIT_SOURCE_LABELS[source as AuditSourceEnum] ?? capitalize(source);
}

/** How a person was signed in when they acted, as the actor card's "Signed in with" row reads. */
const SIGN_IN_LABELS: Partial<Record<AuditSourceEnum, string>> = {
  [AuditSourceEnum.DASHBOARD]: 'Dashboard session',
  [AuditSourceEnum.MCP]: 'OAuth token',
  [AuditSourceEnum.COPILOT]: 'Copilot session',
};

export function formatAuditSignIn(source: string): string {
  return SIGN_IN_LABELS[source as AuditSourceEnum] ?? formatAuditSource(source);
}

const ROLE_LABELS: Record<MemberRoleEnum, string> = {
  [MemberRoleEnum.OWNER]: 'Owner',
  [MemberRoleEnum.ADMIN]: 'Admin',
  [MemberRoleEnum.AUTHOR]: 'Author',
  [MemberRoleEnum.VIEWER]: 'Viewer',
  [MemberRoleEnum.OSS_ADMIN]: 'Admin',
  [MemberRoleEnum.OSS_MEMBER]: 'Member',
};

/** `org:admin` reads "Admin"; a role the dashboard doesn't know reads as its name. */
export function formatAuditRole(role: string): string {
  return ROLE_LABELS[role as MemberRoleEnum] ?? capitalize(role.replace(/^org:/, '').replace(/_/g, ' '));
}

/**
 * Where an event of this kind is recorded: each environment records its own changes, and the organization records
 * the ones that belong to no environment, such as members, sign-ins and billing.
 */
export function formatAuditRecordedOn(event: Pick<IAuditEvent, 'environment'>): string {
  return event.environment ? 'Each environment' : 'Organization';
}

const RESOURCE_TYPE_LABELS: Record<AuditResourceTypeEnum, string> = {
  [AuditResourceTypeEnum.ACCOUNT]: 'Account',
  [AuditResourceTypeEnum.MEMBER]: 'Member',
  [AuditResourceTypeEnum.API_KEY]: 'API key',
  [AuditResourceTypeEnum.CLI_LOGIN]: 'CLI login',
  [AuditResourceTypeEnum.WORKFLOW]: 'Workflow',
  [AuditResourceTypeEnum.LAYOUT]: 'Layout',
  [AuditResourceTypeEnum.TRANSLATION_GROUP]: 'Translation group',
  [AuditResourceTypeEnum.TRANSLATION]: 'Translation',
  [AuditResourceTypeEnum.ENVIRONMENT]: 'Environment',
  [AuditResourceTypeEnum.ENVIRONMENT_VARIABLE]: 'Variable',
  [AuditResourceTypeEnum.INTEGRATION]: 'Integration',
  [AuditResourceTypeEnum.VERCEL_INTEGRATION]: 'Integration',
  [AuditResourceTypeEnum.WEBHOOK_ENDPOINT]: 'Webhook endpoint',
  [AuditResourceTypeEnum.DOMAIN]: 'Domain',
  [AuditResourceTypeEnum.DOMAIN_ROUTE]: 'Domain route',
  [AuditResourceTypeEnum.AGENT]: 'Agent',
  [AuditResourceTypeEnum.BILLING_PLAN]: 'Billing',
  [AuditResourceTypeEnum.USAGE_LIMIT]: 'Usage limit',
  [AuditResourceTypeEnum.ORGANIZATION]: 'Organization',
};

export function formatAuditResourceType(type: string): string {
  return RESOURCE_TYPE_LABELS[type as AuditResourceTypeEnum] ?? capitalize(words(type).map(spell).join(' '));
}

/** A variable's value is kept by environment id: `values.<environmentId>`. */
const VARIABLE_VALUE_FIELD = /^values\.([^.]+)$/;

/** The names an event gives the environments in its changes, from its `details.environments`. */
function environmentNamesOf(event: Pick<IAuditEvent, 'details'>): Record<string, unknown> {
  const environments = event.details?.environments;

  return environments && typeof environments === 'object' ? (environments as Record<string, unknown>) : {};
}

/**
 * How a changed field reads: a variable's value as "<environment> value", named by the event's `details.environments`
 * (the id when the event names no environment, as older events don't), and any other field by its path.
 */
export function formatAuditChangedField(
  change: Pick<IAuditEventChange, 'field'>,
  event: Pick<IAuditEvent, 'resource' | 'details'>
): string {
  const environmentId =
    event.resource.type === AuditResourceTypeEnum.ENVIRONMENT_VARIABLE
      ? VARIABLE_VALUE_FIELD.exec(change.field)?.[1]
      : undefined;
  const name = environmentId ? environmentNamesOf(event)[environmentId] : undefined;

  return typeof name === 'string' && name ? `${name} value` : change.field;
}

/**
 * The environments an organization-wide event touched, such as those whose value of a variable it changed: named as
 * the event names them, else as the dashboard does now, else by id.
 */
export function touchedEnvironmentsOf(
  event: Pick<IAuditEvent, 'environmentIds' | 'details'>,
  environments: Pick<IEnvironment, '_id' | 'name'>[] = []
): Array<{ id: string; name: string }> {
  const named = environmentNamesOf(event);

  return (event.environmentIds ?? []).map((id) => {
    const name = named[id];

    return {
      id,
      name:
        typeof name === 'string' && name ? name : (environments.find((candidate) => candidate._id === id)?.name ?? id),
    };
  });
}

/**
 * What the log calls a person who left the organization. Wherever it names them, in a row, a card or the drawer, their
 * name is struck through and says this on hover.
 */
export const FORMER_MEMBER_LABEL = 'Former member';
/** What the log calls a resource that is gone, on hover over its struck-out name. */
export const DELETED_LABEL = 'Deleted';

/** What a person who acted says on hover when they have left the organization since. */
export function auditActorGoneLabelOf(actor: Pick<IAuditEventActor, 'isFormerMember'>): string | undefined {
  return actor.isFormerMember ? FORMER_MEMBER_LABEL : undefined;
}

/** Resources that are people: one that's gone has left the organization rather than been deleted. */
const PERSON_RESOURCES: string[] = [AuditResourceTypeEnum.MEMBER, AuditResourceTypeEnum.ACCOUNT];

/** What a resource that's gone says on hover: "Former member" for a person, "Deleted" for anything else. */
export function auditResourceGoneLabelOf(
  resource: Pick<IAuditEvent['resource'], 'type' | 'isDeleted'>
): string | undefined {
  if (!resource.isDeleted) {
    return undefined;
  }

  return PERSON_RESOURCES.includes(resource.type) ? FORMER_MEMBER_LABEL : DELETED_LABEL;
}

/**
 * Whether an event belongs to the organization only: it happened in no environment and touched none, such as a member
 * invited or a plan changed. The Scope filter's Organization choice finds these.
 */
export function isOrganizationWide(event: Pick<IAuditEvent, 'environment' | 'environmentIds'>): boolean {
  return !event.environment && (event.environmentIds ?? []).length === 0;
}

/**
 * Details that only name what the changes refer to, not facts of their own: a variable's environments, and the type of
 * each step a workflow's changes are in.
 */
export function isChangeLabelDetail(event: Pick<IAuditEvent, 'resource'>, key: string): boolean {
  return (
    (event.resource.type === AuditResourceTypeEnum.ENVIRONMENT_VARIABLE && key === 'environments') ||
    (event.resource.type === AuditResourceTypeEnum.WORKFLOW && key === 'stepTypes')
  );
}

/** What a resource is called in the log: its name at the time, else its identifier, else its id. */
export function auditResourceName(resource: IAuditEvent['resource']): string {
  return resource.name || resource.identifier || resource.id;
}

type ActorLike = Pick<IAuditEventActor, 'type' | 'id' | 'name' | 'email' | 'keyLast4'> &
  Partial<Pick<IAuditEventActor, 'actingAs'>>;

/** A secret key reads like the API Keys page names it: "Secret key …a1b2". */
export function formatAuditActorName(actor: ActorLike): string {
  switch (actor.type) {
    case AuditActorTypeEnum.SECRET_KEY:
      return actor.keyLast4 ? `Secret key …${actor.keyLast4}` : 'Secret key';
    case AuditActorTypeEnum.UNKNOWN:
      return 'Unknown';
    case AuditActorTypeEnum.NOVU_SUPPORT:
      return 'Novu support';
    case AuditActorTypeEnum.SERVICE:
      return actor.name || capitalize(actor.id ?? 'Service');
    default:
      return actor.name || actor.email || 'Member';
  }
}

/**
 * The second line under an actor in the list: how a person or key reached Novu when it wasn't the dashboard, the
 * member Novu support acted as, or what kind of actor it is when there's no person.
 */
export function formatAuditActorDetail(event: Pick<IAuditEvent, 'actor' | 'source'>): string | undefined {
  const { actor, source } = event;

  if (actor.type === AuditActorTypeEnum.UNKNOWN) {
    return 'Not reported';
  }

  if (actor.type === AuditActorTypeEnum.SERVICE) {
    return 'System';
  }

  if (actor.type === AuditActorTypeEnum.NOVU_SUPPORT) {
    return actor.actingAs ? `as ${actor.actingAs.name || actor.actingAs.email || 'a member'}` : undefined;
  }

  return source === AuditSourceEnum.DASHBOARD ? undefined : `via ${formatAuditSource(source)}`;
}

/** How the drawer's Source row reads, naming the person the Copilot acted for. */
export function formatAuditSourceDetail(event: Pick<IAuditEvent, 'actor' | 'source'>): string {
  const label = formatAuditSource(event.source);

  if (event.source === AuditSourceEnum.COPILOT && event.actor.type === AuditActorTypeEnum.MEMBER && event.actor.name) {
    return `${label}, on behalf of ${event.actor.name.split(' ')[0]}`;
  }

  return label;
}

/** The Actor filter's options: an actor with an id is found by it; one without, by its kind. */
export function auditActorFilterValue(actor: Pick<IAuditActorSummary, 'type' | 'id'>): string {
  return actor.id ? `id:${actor.id}` : `type:${actor.type}`;
}

export function parseAuditActorFilterValue(value: string | undefined): { actorIds?: string[]; actorTypes?: string[] } {
  if (value?.startsWith('id:')) {
    return { actorIds: [value.slice(3)] };
  }

  if (value?.startsWith('type:')) {
    return { actorTypes: [value.slice(5)] };
  }

  return {};
}

/** A secret key is known by the SHA-256 hash of the key, which is never shown: 64 hexadecimal characters. */
const KEY_HASH = /^[a-f0-9]{64}$/i;

/**
 * The Actor filter's label for a chosen actor the current period doesn't list, so their name isn't known: their kind
 * for a kind of actor, "Secret key" for a key (never its hash), and the id otherwise.
 */
export function formatAuditActorFilterLabel(value: string): string {
  const { actorIds, actorTypes } = parseAuditActorFilterValue(value);
  const [type] = actorTypes ?? [];
  const [id] = actorIds ?? [];

  if (type) {
    return formatAuditActorName({ type: type as AuditActorTypeEnum });
  }

  if (id) {
    return KEY_HASH.test(id) ? formatAuditActorName({ type: AuditActorTypeEnum.SECRET_KEY }) : id;
  }

  return value;
}

const BROWSERS: Array<[RegExp, string]> = [
  [/Edg\/(\d+)/, 'Edge'],
  [/OPR\/(\d+)/, 'Opera'],
  [/Firefox\/(\d+)/, 'Firefox'],
  [/Chrome\/(\d+)/, 'Chrome'],
  [/Version\/(\d+)[\d.]* .*Safari\//, 'Safari'],
];

const SYSTEMS: Array<[RegExp, string]> = [
  [/iPhone|iPad|iPod/, 'iOS'],
  [/Android/, 'Android'],
  [/Mac OS X|Macintosh/, 'macOS'],
  [/Windows/, 'Windows'],
  [/CrOS/, 'ChromeOS'],
  [/Linux/, 'Linux'],
];

/** A browser's user agent reads "Chrome 131 · macOS"; anything else, such as `novu-cli/2.4.0`, stays as it is. */
export function summarizeUserAgent(userAgent: string): string {
  const browser = BROWSERS.find(([pattern]) => pattern.test(userAgent));

  if (!browser) {
    return userAgent;
  }

  const version = userAgent.match(browser[0])?.[1];
  const system = SYSTEMS.find(([pattern]) => pattern.test(userAgent))?.[1];

  return [`${browser[1]}${version ? ` ${version}` : ''}`, system].filter(Boolean).join(' · ');
}

/** The verb an action ends in, such as "deleted" for `workflow.deleted` or "role changed" for `member.role_changed`. */
function actionVerb(action: string): string {
  return words(action.slice(action.indexOf('.') + 1))
    .map(spell)
    .join(' ');
}

export function isMergedUpdate(event: Pick<IAuditEvent, 'run'>): boolean {
  return (event.run?.saves ?? 0) > 1;
}

/** How the drawer names each detail the log keeps; any other key is spelled out from its name. */
const DETAIL_LABELS: Record<string, string> = {
  sessionId: 'Session',
  previousDefaultLayout: 'Previous default layout',
  duplicatedFrom: 'Duplicated from',
  previousPrimary: 'Replaced',
  replacedKeys: 'Replaced keys',
  published: 'Published',
  publishedCount: 'Published items',
  moreCount: 'Not listed',
  fromEnvironment: 'From environment',
  role: 'Role',
  runtime: 'Runtime',
  secretKey: 'Secret key',
  removedIntegration: 'Removed integration',
  removedFromSteps: 'Removed from steps',
  mcpServer: 'MCP server',
  integration: 'Integration',
  providerId: 'Provider',
  channel: 'Channel',
  slug: 'Slug',
  hasLogo: 'Logo',
  steps: 'Steps',
  skipped: 'Skipped',
  // A step resolver's hash, which the CLI shows as its version after a deploy.
  stepResolverHash: 'Version',
  failed: 'Failed',
  layouts: 'Layouts',
  locales: 'Locales',
  resources: 'Resources',
  translationsDisabled: 'Translations turned off',
  webhooks: 'Webhooks',
};

/** A detail's key as the drawer labels it: `previousDefaultLayout` reads "Previous default layout". */
export function formatAuditDetailLabel(key: string): string {
  const known = DETAIL_LABELS[key];

  if (known) {
    return known;
  }

  const spelled = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((word) => spell(word.toLowerCase()))
    .join(' ');

  return capitalize(spelled || key);
}

/**
 * A detail's value as plain text, one line each: a list reads as a comma-separated line, a named thing by its name,
 * and any other object as one "Label: value" line per key. Never as JSON.
 */
export function formatAuditDetailValue(key: string, value: unknown): string[] {
  if (key === 'role' && typeof value === 'string') {
    return [formatAuditRole(value)];
  }

  // The environments an organization-wide event touched, by id: shown by their names.
  if (key === 'environments' && isPlainObject(value)) {
    return [inlineDetail(Object.values(value))];
  }

  // What a publish changed, one line each, such as "Workflow updated: Payment Failed".
  if (key === 'published' && Array.isArray(value) && value.some(isPublishedItem)) {
    return value.map((item) => (isPublishedItem(item) ? publishedItemLine(item) : inlineDetail(item)));
  }

  if (isPlainObject(value) && !isNamed(value)) {
    return Object.entries(value).map(
      ([childKey, child]) => `${formatAuditDetailLabel(childKey)}: ${inlineDetail(child)}`
    );
  }

  return [inlineDetail(value)];
}

function inlineDetail(value: unknown): string {
  if (value === null || value === undefined || value === '') {
    return '—';
  }

  if (typeof value === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  if (Array.isArray(value)) {
    return value.length > 0 ? value.map(inlineDetail).join(', ') : '—';
  }

  if (isPlainObject(value)) {
    if (isNamed(value)) {
      return value.name;
    }

    // A thing the log knows only by its id, such as a Vercel project Vercel didn't name.
    if (Object.keys(value).length === 1 && typeof value.id === 'string') {
      return value.id;
    }

    return Object.entries(value)
      .map(([childKey, child]) => `${formatAuditDetailLabel(childKey)}: ${inlineDetail(child)}`)
      .join('; ');
  }

  return String(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A thing the log names, such as `{ id, name }`: shown by its name. */
function isNamed(value: Record<string, unknown>): value is Record<string, unknown> & { name: string } {
  return typeof value.name === 'string' && value.name !== '';
}

type PublishedItem = { type: string; name: string; action: string };

/** A resource a publish changed, as `environment.published` lists it: `{ type, id, identifier, name, action }`. */
function isPublishedItem(value: unknown): value is PublishedItem {
  return (
    isPlainObject(value) &&
    typeof value.type === 'string' &&
    typeof value.action === 'string' &&
    typeof value.name === 'string'
  );
}

/** A resource a publish changed, as the drawer lists it: "Workflow updated: Payment Failed". */
function publishedItemLine(item: PublishedItem): string {
  return `${formatAuditAction(`${item.type}.${item.action}`)}: ${item.name}`;
}

/**
 * The detail a duplicate keeps of what it copied: the workflow's or layout's id and name. Layout duplicates recorded
 * before they kept the id have the name only.
 */
export const DUPLICATED_FROM_DETAIL = 'duplicatedFrom';

/** The detail an integration set as primary keeps of the integration that was primary before. */
export const PREVIOUS_PRIMARY_DETAIL = 'previousPrimary';

/** Details that name another resource; the drawer shows each in a row of its own. */
export const RESOURCE_DETAILS = [DUPLICATED_FROM_DETAIL, PREVIOUS_PRIMARY_DETAIL];

/** What a duplicate copied, from its details; `undefined` for any other event. */
export function duplicatedFromOf(event: Pick<IAuditEvent, 'details'>): { id?: string; name: string } | undefined {
  return resourceDetailOf(event, DUPLICATED_FROM_DETAIL);
}

/** The integration an `integration.primary_set` took primary from; `undefined` when none was primary. */
export function previousPrimaryOf(event: Pick<IAuditEvent, 'details'>): { id?: string; name: string } | undefined {
  return resourceDetailOf(event, PREVIOUS_PRIMARY_DETAIL);
}

/** A detail that names another resource, as `{ id, name }` or, as older layout duplicates keep it, by name alone. */
function resourceDetailOf(event: Pick<IAuditEvent, 'details'>, key: string): { id?: string; name: string } | undefined {
  const value = event.details?.[key];

  if (typeof value === 'string') {
    return value ? { name: value } : undefined;
  }

  if (!value || typeof value !== 'object') {
    return undefined;
  }

  const { id, name } = value as { id?: unknown; name?: unknown };

  return typeof name === 'string' && name ? { ...(typeof id === 'string' && id ? { id } : {}), name } : undefined;
}

type SentenceEvent = Pick<IAuditEvent, 'action' | 'resource' | 'changes' | 'run'> &
  Partial<Pick<IAuditEvent, 'details' | 'actor' | 'environment'>>;

/**
 * The drawer's sentence after the actor: a verb, then the thing it was done to in bold, then anything after it. A
 * sentence that names the event's resource last has its name as `resourceName`, after the suffix: the copy in
 * "duplicated Welcome as Welcome (Copy)", the environment in "published changes from Development to Production". The
 * drawer strikes out the resource's name where the sentence has it, when the resource is gone.
 */
export type AuditEventSentence = { verb: string; object?: string; suffix?: string; resourceName?: string };

type SentenceOf = (event: SentenceEvent, name: string) => AuditEventSentence;

/** The text a change of `field` ended with, when the event recorded one. */
function changedToText(event: SentenceEvent, field: string): string | undefined {
  const after = event.changes.find((change) => change.field === field)?.after;

  return typeof after === 'string' && after ? after : undefined;
}

/** Whether a change of `field` ended on or off, when the event recorded one. */
function changedToFlag(event: SentenceEvent, field: string): boolean | undefined {
  const after = event.changes.find((change) => change.field === field)?.after;

  return typeof after === 'boolean' ? after : undefined;
}

function detailText(event: SentenceEvent, key: string): string | undefined {
  const value = event.details?.[key];

  return typeof value === 'string' && value ? value : undefined;
}

/** A detail that names something, as `{ id, name }` or, as events recorded before it named ids, by name alone. */
function detailName(event: SentenceEvent, key: string): string | undefined {
  const value = event.details?.[key];

  return isPlainObject(value) && isNamed(value) ? value.name : detailText(event, key);
}

/** Whether the person changed is the one who made the change, as when a member leaves or joins by themselves. */
function isActorTheResource(event: SentenceEvent): boolean {
  return Boolean(event.actor?.id) && event.actor?.id === event.resource.id;
}

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  pro: 'Pro',
  business: 'Team',
  enterprise: 'Enterprise',
  unlimited: 'Unlimited',
};

/** Sentences for actions that don't read as "<verb> <name>"; every other action uses its verb and the resource. */
const SENTENCES: Partial<Record<AuditActionEnum, SentenceOf>> = {
  [AuditActionEnum.USER_SIGNED_IN]: () => ({ verb: 'signed in' }),
  [AuditActionEnum.USER_SIGNED_OUT]: () => ({ verb: 'signed out' }),
  [AuditActionEnum.USER_SESSION_REVOKED]: () => ({ verb: 'revoked a session' }),
  [AuditActionEnum.USER_MFA_ENABLED]: () => ({ verb: 'turned on two-factor authentication' }),
  [AuditActionEnum.USER_MFA_DISABLED]: () => ({ verb: 'turned off two-factor authentication' }),
  [AuditActionEnum.USER_PASSWORD_CHANGED]: () => ({ verb: 'changed their password' }),
  [AuditActionEnum.USER_PASSWORD_RESET]: () => ({ verb: 'reset their password' }),
  [AuditActionEnum.USER_EMAIL_CHANGED]: (event) => {
    const email = changedToText(event, 'email');

    return email ? { verb: 'changed their email to', object: email } : { verb: 'changed their email' };
  },
  [AuditActionEnum.USER_DELETED]: (event, name) =>
    isActorTheResource(event) ? { verb: 'deleted their account' } : { verb: 'deleted the account of', object: name },
  [AuditActionEnum.MEMBER_INVITED]: (event, name) => {
    const role = detailText(event, 'role');

    return { verb: 'invited', object: name, ...(role ? { suffix: `as ${formatAuditRole(role)}` } : {}) };
  },
  [AuditActionEnum.MEMBER_INVITE_RESENT]: (_event, name) => ({ verb: 'resent the invitation to', object: name }),
  [AuditActionEnum.MEMBER_INVITE_REVOKED]: (_event, name) => ({ verb: 'revoked the invitation to', object: name }),
  [AuditActionEnum.MEMBER_JOINED]: (event, name) =>
    isActorTheResource(event)
      ? { verb: 'joined the organization' }
      : { verb: 'added', object: name, suffix: 'to the organization' },
  [AuditActionEnum.MEMBER_REMOVED]: (event, name) =>
    isActorTheResource(event)
      ? { verb: 'left the organization' }
      : { verb: 'removed', object: name, suffix: 'from the organization' },
  [AuditActionEnum.MEMBER_ROLE_CHANGED]: (event, name) => {
    const role = changedToText(event, 'role');

    return { verb: 'changed the role of', object: name, ...(role ? { suffix: `to ${formatAuditRole(role)}` } : {}) };
  },
  [AuditActionEnum.API_KEY_CREATED]: (_event, name) => ({ verb: 'created the secret key', object: name }),
  [AuditActionEnum.API_KEY_DELETED]: (_event, name) => ({ verb: 'deleted the secret key', object: name }),
  [AuditActionEnum.API_KEY_REGENERATED]: (_event, name) => ({ verb: 'regenerated the secret key', object: name }),
  // A login is named by the machine that asked, when it said.
  [AuditActionEnum.CLI_LOGIN_APPROVED]: (_event, name) =>
    name && name !== 'CLI' ? { verb: 'approved a CLI login on', object: name } : { verb: 'approved a CLI login' },
  [AuditActionEnum.WORKFLOW_STATUS_CHANGED]: (event, name) => ({
    verb: 'turned',
    object: name,
    suffix: changedToFlag(event, 'active') === false ? 'off' : 'on',
  }),
  // Recorded in the environment it went to; a publish that failed partway says so.
  [AuditActionEnum.WORKFLOW_PUBLISHED]: (event, name) => {
    const from = detailName(event, 'fromEnvironment');
    const to = event.environment?.name;
    const route = [from ? `from ${from}` : undefined, to ? `to ${to}` : undefined].filter(Boolean).join(' ');

    return {
      verb: event.details?.failed === true ? 'tried to publish' : 'published',
      object: name,
      ...(route ? { suffix: route } : {}),
    };
  },
  [AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED]: (_event, name) => ({
    verb: 'updated the preferences of',
    object: name,
  }),
  // Names the steps that run the resolver now; when the plan's limit skipped every step of the workflow, it only tried.
  [AuditActionEnum.WORKFLOW_STEP_RESOLVER_DEPLOYED]: (event, name) => {
    const steps = namesIn(event, 'steps');
    const skipped = namesIn(event, 'skipped');

    if (steps.length > 0) {
      return { verb: 'deployed the step resolver for', object: stepsLabel(steps), suffix: 'in', resourceName: name };
    }

    return skipped.length > 0
      ? { verb: 'tried to deploy the step resolver for', object: stepsLabel(skipped), suffix: 'in', resourceName: name }
      : { verb: 'deployed the step resolver for', object: name };
  },
  [AuditActionEnum.WORKFLOW_STEP_RESOLVER_DISCONNECTED]: (event, name) => {
    const [step] = namesIn(event, 'steps');

    return step
      ? { verb: 'disconnected the step resolver from', object: step, suffix: 'in', resourceName: name }
      : { verb: 'disconnected the step resolver from', object: name };
  },
  [AuditActionEnum.LAYOUT_DEFAULT_SET]: (_event, name) => ({
    verb: 'set',
    object: name,
    suffix: 'as the default layout',
  }),
  // A translation group is named by the workflow or layout it translates; a translation adds its locale.
  [AuditActionEnum.TRANSLATION_GROUP_CREATED]: (_event, name) => ({ verb: 'turned on translations for', object: name }),
  [AuditActionEnum.TRANSLATION_GROUP_UPDATED]: (_event, name) => ({
    verb: 'updated the translations of',
    object: name,
  }),
  [AuditActionEnum.TRANSLATION_GROUP_DELETED]: (_event, name) => ({
    verb: 'deleted the translations of',
    object: name,
  }),
  [AuditActionEnum.TRANSLATION_CREATED]: (_event, name) => ({ verb: 'added the translation', object: name }),
  [AuditActionEnum.TRANSLATION_UPDATED]: (_event, name) => ({ verb: 'updated the translation', object: name }),
  [AuditActionEnum.TRANSLATION_DELETED]: (_event, name) => ({ verb: 'deleted the translation', object: name }),
  // An upload imports into one workflow or layout; a master file imports one locale for many.
  [AuditActionEnum.TRANSLATION_IMPORTED]: (event, name) =>
    event.resource.type === AuditResourceTypeEnum.TRANSLATION
      ? { verb: 'imported translations for', object: name }
      : { verb: 'imported translations into', object: name },
  [AuditActionEnum.TRANSLATION_DEFAULT_LOCALE_CHANGED]: (event) => {
    const locale = changedToText(event, 'defaultLocale');

    return locale ? { verb: 'changed the default locale to', object: locale } : { verb: 'changed the default locale' };
  },
  [AuditActionEnum.ENVIRONMENT_PUBLISHED]: (event, name) => {
    const from = detailName(event, 'fromEnvironment');

    return from
      ? { verb: 'published changes from', object: from, suffix: 'to', resourceName: name }
      : { verb: 'published changes to', object: name };
  },
  [AuditActionEnum.ENVIRONMENT_BRIDGE_URL_UPDATED]: (_event, name) => ({
    verb: 'changed the bridge URL of',
    object: name,
  }),
  [AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED]: (_event, name) => ({
    verb: 'rotated the signing secret of',
    object: name,
  }),
  [AuditActionEnum.DOMAIN_CREATED]: (_event, name) => ({ verb: 'added the domain', object: name }),
  [AuditActionEnum.DOMAIN_VERIFIED]: (_event, name) => ({ verb: 'verified the domain', object: name }),
  [AuditActionEnum.DOMAIN_UPDATED]: (_event, name) => ({ verb: 'updated the domain', object: name }),
  [AuditActionEnum.DOMAIN_DELETED]: (_event, name) => ({ verb: 'removed the domain', object: name }),
  [AuditActionEnum.DOMAIN_ROUTE_CREATED]: (_event, name) => ({ verb: 'added the route', object: name }),
  [AuditActionEnum.DOMAIN_ROUTE_UPDATED]: (_event, name) => ({ verb: 'updated the route', object: name }),
  [AuditActionEnum.DOMAIN_ROUTE_DELETED]: (_event, name) => ({ verb: 'removed the route', object: name }),
  [AuditActionEnum.INTEGRATION_PRIMARY_SET]: (event, name) => {
    const channel = detailText(event, 'channel');

    return {
      verb: 'made',
      object: name,
      suffix: channel ? `the primary ${channel} integration` : 'the primary integration',
    };
  },
  // The connection is named "Vercel"; a link or an unlink names the project when it was one.
  [AuditActionEnum.VERCEL_CONNECTED]: (_event, name) => ({ verb: 'connected', object: name }),
  [AuditActionEnum.VERCEL_PROJECTS_LINKED]: (event) => vercelProjectsSentence(event, 'linked', 'linkedProjects'),
  [AuditActionEnum.VERCEL_PROJECTS_UNLINKED]: (event) => vercelProjectsSentence(event, 'unlinked', 'unlinkedProjects'),
  [AuditActionEnum.VERCEL_DISCONNECTED]: (_event, name) => ({ verb: 'disconnected', object: name }),
  [AuditActionEnum.AGENT_BRIDGE_UPDATED]: (_event, name) => ({ verb: 'changed the bridge of', object: name }),
  [AuditActionEnum.AGENT_RUNTIME_UPDATED]: (_event, name) => ({ verb: 'changed the runtime of', object: name }),
  // An agent's MCP server or integration first, then the agent itself, which is the event's resource.
  [AuditActionEnum.AGENT_MCP_SERVER_ADDED]: (event, name) => agentPartSentence(event, name, 'added', MCP_SERVER, 'to'),
  [AuditActionEnum.AGENT_MCP_SERVER_UPDATED]: (event, name) =>
    agentPartSentence(event, name, 'updated', MCP_SERVER, 'of'),
  [AuditActionEnum.AGENT_MCP_SERVER_REMOVED]: (event, name) =>
    agentPartSentence(event, name, 'removed', MCP_SERVER, 'from'),
  [AuditActionEnum.AGENT_INTEGRATION_ADDED]: (event, name) =>
    agentPartSentence(event, name, 'connected', INTEGRATION, 'to'),
  [AuditActionEnum.AGENT_INTEGRATION_UPDATED]: (event, name) =>
    agentPartSentence(event, name, 'updated', INTEGRATION, 'on'),
  [AuditActionEnum.AGENT_INTEGRATION_REMOVED]: (event, name) =>
    agentPartSentence(event, name, 'disconnected', INTEGRATION, 'from'),
  [AuditActionEnum.BILLING_PLAN_CHANGED]: (event) => {
    const plan = changedToText(event, 'plan');
    const label = plan ? (PLAN_LABELS[plan] ?? capitalize(plan)) : undefined;

    if (!label) {
      return { verb: 'changed the plan' };
    }

    return { verb: 'changed the plan to', object: changedToFlag(event, 'isTrial') ? `${label} (trial)` : label };
  },
  // The organization has one set of usage limits, named "Usage limits".
  [AuditActionEnum.USAGE_LIMIT_SET]: () => ({ verb: 'changed the usage limits' }),
  [AuditActionEnum.USAGE_LIMIT_REMOVED]: () => ({ verb: 'removed the usage limits' }),
  [AuditActionEnum.ORGANIZATION_UPDATED]: (event, name) => {
    const renamedTo = changedToText(event, 'name');

    return renamedTo
      ? { verb: 'renamed the organization to', object: renamedTo }
      : { verb: 'updated the settings of', object: name };
  },
};

/**
 * A part of an agent, as the agent's events name it in their details: an MCP server in `mcpServer` (its id, its catalog
 * id as `identifier`, and its name) or an integration in `integration` (its id, identifier, name and provider). And how
 * a sentence calls it, with its name and without.
 */
type AgentPart = { detail: string; named?: string; unnamed: string };

const MCP_SERVER: AgentPart = { detail: 'mcpServer', named: 'the MCP server', unnamed: 'an MCP server' };
const INTEGRATION: AgentPart = { detail: 'integration', unnamed: 'an integration' };

/**
 * A change to one of an agent's parts, an MCP server or an integration: "added the MCP server Linear to Support bot".
 * The part is named by the event's details and the agent is the event's resource, struck out when the agent is gone.
 */
function agentPartSentence(
  event: SentenceEvent,
  agentName: string,
  verb: string,
  part: AgentPart,
  preposition: string
): AuditEventSentence {
  const partName = detailName(event, part.detail);

  if (!partName) {
    return { verb: `${verb} ${part.unnamed} ${preposition}`, object: agentName };
  }

  return {
    verb: part.named ? `${verb} ${part.named}` : verb,
    object: partName,
    suffix: preposition,
    resourceName: agentName,
  };
}

/** The projects a link or an unlink names: "linked the Vercel project acme-web", or "unlinked 2 Vercel projects". */
function vercelProjectsSentence(event: SentenceEvent, verb: string, key: string): AuditEventSentence {
  const projects = namesIn(event, key);

  if (projects.length === 1) {
    return { verb: `${verb} the Vercel project`, object: projects[0] };
  }

  return projects.length > 1
    ? { verb, object: `${projects.length} Vercel projects` }
    : { verb: `${verb} Vercel projects` };
}

/** What a detail lists, such as the projects of a Vercel link or the steps of a deploy: by name, else by id. */
function namesIn(event: SentenceEvent, key: string): string[] {
  const listed = event.details?.[key];

  return Array.isArray(listed) ? listed.map(inlineDetail) : [];
}

/** Steps as a sentence names them: one by its name, more by how many, such as "3 steps". */
function stepsLabel(steps: string[]): string {
  return steps.length === 1 ? steps[0] : `${steps.length} steps`;
}

/**
 * The sentence the drawer opens with, after the actor, in plain English: "changed 2 fields in Payment failed",
 * "updated Payment failed 23 times", "set Default layout as the default layout", "changed the plan to Enterprise" or
 * "duplicated Welcome as Welcome (Copy)".
 */
export function describeAuditEvent(event: SentenceEvent): AuditEventSentence {
  const name = auditResourceName(event.resource);
  const verb = actionVerb(event.action);
  const source = verb === 'duplicated' ? duplicatedFromOf(event) : undefined;

  if (source) {
    return { verb, object: source.name, suffix: 'as', resourceName: name };
  }

  if (isMergedUpdate(event)) {
    return { verb: 'updated', object: name, suffix: `${event.run?.saves} times` };
  }

  const special = SENTENCES[event.action];

  if (special) {
    return special(event, name);
  }

  if (verb === 'updated' && event.changes.length > 0) {
    const count = event.changes.length;

    return { verb: `changed ${count} ${count === 1 ? 'field' : 'fields'} in`, object: name };
  }

  return { verb, object: name };
}

/**
 * The whole sentence as text, the way the drawer reads it: the actor, how they reached Novu when it wasn't the
 * dashboard, and what they did.
 */
export function auditEventSentence(event: SentenceEvent & Pick<IAuditEvent, 'actor' | 'source'>): string {
  const { verb, object, suffix, resourceName } = describeAuditEvent(event);

  return [formatAuditActorName(event.actor), auditActorInSentence(event), verb, object, suffix, resourceName]
    .filter(Boolean)
    .join(' ');
}

/**
 * What the sentence says right after the actor: how a person reached Novu when it wasn't the dashboard ("via CLI"),
 * or the member Novu support acted as ("as Liam Chen").
 */
export function auditActorInSentence(event: Pick<IAuditEvent, 'actor' | 'source'>): string | undefined {
  const detail = formatAuditActorDetail(event);

  return detail?.startsWith('via ') || detail?.startsWith('as ') ? detail : undefined;
}
