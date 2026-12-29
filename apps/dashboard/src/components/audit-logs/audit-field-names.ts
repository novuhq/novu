import { AuditResourceTypeEnum, EmailProviderIdEnum, type IAuditEvent } from '@novu/shared';
import { SUBSCRIBER_ACCESS_MODE_SETTING_LABEL } from '@/components/agents/subscriber-access-copy';
import { PREFERENCE_CHANNEL_LABELS } from '@/utils/channels';
import { StepTypeEnum } from '@/utils/enums';
import { environmentNamesOf, formatAuditDetailLabel } from './audit-log-format';

/**
 * How a changed field reads: the name its setting has in the dashboard, then the rest of its keys, such as one people
 * chose in a step's data object. A field with no name is only its keys.
 */
export type AuditFieldName = { name?: string; rest: string[] };

type Names = Map<string, string>;

function namesOf(names: Record<string, string>): Names {
  return new Map(Object.entries(names));
}

/** Conditions are kept under the word that joins them, written as the conditions editor writes it. */
function conditionNamesOf(path: string, name: string): Record<string, string> {
  return { [path]: name, [`${path}.and`]: `${name} (AND)`, [`${path}.or`]: `${name} (OR)` };
}

/** What the step editor calls a step's controls. */
const CONTROL_NAMES = namesOf({
  ...conditionNamesOf('skip', 'Step conditions'),
  subject: 'Subject',
  body: 'Body',
  editorType: 'Editor type',
  layoutId: 'Layout',
  'from.name': 'Sender name',
  'from.email': 'Sender email',
  replyTo: 'Reply-to',
  preheader: 'Preheader text',
  useProviderDefaults: 'Use provider defaults',
  disableOutputSanitization: 'Disable content sanitization',
  avatar: 'Avatar',
  'primaryAction.label': 'Primary action label',
  'primaryAction.redirect.url': 'Primary action URL',
  'primaryAction.redirect.target': 'Primary action target',
  'secondaryAction.label': 'Secondary action label',
  'secondaryAction.redirect.url': 'Secondary action URL',
  'secondaryAction.redirect.target': 'Secondary action target',
  'redirect.url': 'Redirect URL',
  'redirect.target': 'Redirect target',
  data: 'Data object',
  extendToSchedule: 'Extend to subscriber’s schedule',
});

/** Controls whose name depends on the type of their step. */
const CONTROL_NAMES_BY_STEP_TYPE: Partial<Record<StepTypeEnum, Names>> = {
  [StepTypeEnum.DELAY]: namesOf({
    type: 'Delay type',
    amount: 'Delay amount',
    unit: 'Delay unit',
    cron: 'Delay schedule',
    dynamicKey: 'Dynamic delay key',
  }),
  [StepTypeEnum.DIGEST]: namesOf({
    type: 'Digest type',
    amount: 'Digest window amount',
    unit: 'Digest window unit',
    cron: 'Digest schedule',
    digestKey: 'Group events by',
    lookBackWindow: 'Look-back window',
    'lookBackWindow.amount': 'Look-back window amount',
    'lookBackWindow.unit': 'Look-back window unit',
  }),
  [StepTypeEnum.THROTTLE]: namesOf({
    type: 'Throttle type',
    amount: 'Throttle window amount',
    unit: 'Throttle window unit',
    dynamicKey: 'Dynamic window key',
    threshold: 'Execution threshold',
    throttleKey: 'Group throttling by',
  }),
  [StepTypeEnum.HTTP_REQUEST]: namesOf({
    method: 'Request method',
    url: 'Request URL',
    headers: 'Request headers',
    body: 'Request body',
    responseBodySchema: 'Response body schema',
    enforceSchemaValidation: 'Enforce schema validation',
    continueOnFailure: 'Continue on failure',
  }),
};

/** What the workflow editor calls each preference. */
const PREFERENCE_NAMES = namesOf({
  'all.enabled': 'All channels',
  'all.readOnly': 'Critical workflow',
  ...Object.fromEntries(
    Object.entries(PREFERENCE_CHANNEL_LABELS).map(([channel, label]) => [`channels.${channel}.enabled`, label])
  ),
});

/** What the dashboard calls any other setting, where its key spelled out would say something else. */
const SETTING_NAMES = namesOf({
  // Workflows and layouts
  severity: 'Notification severity',
  critical: 'Critical workflow',
  validatePayload: 'Enforce schema validation',
  isTranslationEnabled: 'Enable Translations',
  'agent.identifier': 'Agent',
  [`agent.providers.${EmailProviderIdEnum.NovuAgent}.replyTo`]: 'Email Reply-to',
  cta: 'Call to action',
  'controls.email.body': 'Body',
  'controls.email.editorType': 'Editor type',
  // Environments and their variables
  subscriberTokensRequired: 'Require signed subscriber tokens',
  isSecret: 'Secret',
  // Integrations and webhook endpoints
  ...conditionNamesOf('rules', 'Conditions'),
  inboundWebhookEnabled: 'Activity tracking',
  inboxCount: 'Use inbox count in badge',
  projectName: 'Team ID',
  AppIOBaseUrl: 'Base URL',
  filterTypes: 'Event types',
  // Agents
  'behavior.acknowledgeOnReceived': 'Acknowledge incoming messages',
  'behavior.reactionOnResolved': 'Reaction when resolved',
  'behavior.replyPolicy': 'Reply policy',
  'behavior.subscriberAccess': SUBSCRIBER_ACCESS_MODE_SETTING_LABEL,
  ...conditionNamesOf('behavior.accessRule', 'Access rule'),
  'behavior.welcomeMessage': 'Welcome message',
  // The organization
  removeNovuBranding: 'Remove Novu branding',
  defaultLocale: 'Default language',
  targetLocales: 'Target languages',
  isTrial: 'Trial',
  'copilot.dashboardEnabled': 'Novu Copilot',
  'copilot.slackEnabled': 'Copilot in Slack',
  'copilot.editsEnabled': 'Edits from Copilot',
  'dataPrivacy.hide.enabled': 'Hide customer data',
  'dataPrivacy.hide.payload': 'Hide payloads and step results',
  'dataPrivacy.hide.messageContent': 'Hide message content and agent conversations',
  'dataPrivacy.hide.subscriber': 'Hide subscriber details',
  'dataPrivacy.filter.enabled': 'Filter sensitive fields',
  'dataPrivacy.sensitiveFields': 'Sensitive fields',
  'usageLimits.workflowRuns.onDemandLimit': 'On-demand limit',
  'usageLimits.pauseAtLimit': 'Pause at limit',
  'usageLimits.alerts.enabled': 'Usage alerts',
  'usageLimits.alerts.sendTo': 'Send usage alerts to',
});

/** Keys that only hold settings the dashboard shows one by one; `message` is a step's, from the older API. */
const CONTAINER_KEYS = ['credentials', 'configurations', 'branding', 'message'];

/** What the schema editor calls what it sets on a property, where the keyword spelled out would say something else. */
const SCHEMA_KEYWORD_NAMES = namesOf({
  default: 'Default value',
  enum: 'Choices',
  required: 'Required properties',
});

/**
 * The setting a path leads into, by the longest part of the path that has a name. No setting has a dot in its key, so a
 * key with one is a key people chose: a control called `from.name` is not the sender's name.
 */
function nameIn(names: Names | undefined, keys: string[]): AuditFieldName | undefined {
  for (let length = keys.length; length > 0; length -= 1) {
    const part = keys.slice(0, length);
    const name = part.some((key) => key.includes('.')) ? undefined : names?.get(part.join('.'));

    if (name) {
      return { name, rest: keys.slice(length) };
    }
  }

  return undefined;
}

/** A resource's own setting: as the dashboard calls it, else its key spelled out, so `stepOrder` is "Step order". */
function settingNameOf(keys: string[]): AuditFieldName {
  const [key, ...inside] = keys;

  if (CONTAINER_KEYS.includes(key) && inside.length > 0) {
    return settingNameOf(inside);
  }

  return nameIn(SETTING_NAMES, keys) ?? { name: formatAuditDetailLabel(key), rest: inside };
}

/** A field of the event's resource. A variable's value is named by its environment, as the event names it. */
export function resourceFieldNameOf(keys: string[], event: Pick<IAuditEvent, 'resource' | 'details'>): AuditFieldName {
  const [key, environmentId, ...inside] = keys;
  const isVariableValue = event.resource.type === AuditResourceTypeEnum.ENVIRONMENT_VARIABLE && key === 'values';
  const environment = isVariableValue ? environmentNamesOf(event)[environmentId] : undefined;

  return typeof environment === 'string' && environment
    ? { name: `${environment} value`, rest: inside }
    : settingNameOf(keys);
}

/**
 * A field of a workflow's step, by its keys after the step's id. A control the step editor doesn't have is one the
 * workflow's code declares, so it keeps its path.
 */
export function stepFieldNameOf(keys: string[], stepType: StepTypeEnum | undefined): AuditFieldName {
  const [part, ...control] = keys;

  if (part !== 'controlValues' || control.length === 0) {
    return settingNameOf(keys);
  }

  const namesByType = stepType && CONTROL_NAMES_BY_STEP_TYPE[stepType];

  return nameIn(namesByType, control) ?? nameIn(CONTROL_NAMES, control) ?? { rest: control };
}

/**
 * A workflow preference, by its keys after `preferences`. They start with `user` when people set it and with `default`
 * when it's the workflow's own; one save can change both, so a default says it is one. A preference set through the
 * older API starts with neither.
 */
export function preferenceNameOf(keys: string[]): AuditFieldName {
  const isDefault = keys[0] === 'default';
  const named = nameIn(PREFERENCE_NAMES, isDefault || keys[0] === 'user' ? keys.slice(1) : keys);

  if (!named) {
    return { rest: keys };
  }

  return isDefault ? { ...named, name: `${named.name} (default)` } : named;
}

/**
 * A field of a payload schema, by its keys after `payloadSchema`: what changed about which property, so
 * `properties.order.properties.id.type` is "Type of" `order.id`. One nested deeper than that keeps its path, and so does
 * a choice of schemas, such as `anyOf`.
 */
export function payloadSchemaFieldNameOf(keys: string[]): AuditFieldName {
  const property: string[] = [];
  let rest = keys;

  // A list's items count as a part of its property, such as `tags.items`.
  while (rest.length > 1 && (rest[0] === 'properties' || rest[0] === 'items')) {
    const isItems = rest[0] === 'items';
    property.push(isItems ? 'items' : rest[1]);
    rest = rest.slice(isItems ? 1 : 2);
  }

  const [keyword, ...inside] = rest;

  if (keyword === undefined) {
    return { name: 'Property', rest: property };
  }

  if (inside.length > 0 || keyword.endsWith('Of')) {
    return { rest: keys };
  }

  const name = SCHEMA_KEYWORD_NAMES.get(keyword) ?? formatAuditDetailLabel(keyword);

  return { name: property.length > 0 ? `${name} of` : name, rest: property };
}
