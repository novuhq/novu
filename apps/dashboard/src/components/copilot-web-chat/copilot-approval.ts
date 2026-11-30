import type { AgentApprovalPart } from '@novu/js';
import { normalizeToolName } from './copilot-web-chat-utils';

type ApprovalChange = Pick<AgentApprovalPart, 'toolName' | 'input'>;

/** What the dashboard knows of the integration a change targets; the Copilot only passes its id. */
export type CopilotApprovalIntegration = { name?: string; environmentName?: string };

const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

function describeSubject(integration?: CopilotApprovalIntegration): string {
  if (!integration?.name) return 'this integration';

  return integration.environmentName
    ? `"${integration.name}" in ${integration.environmentName}`
    : `"${integration.name}"`;
}

function describeUpdate(input: Record<string, unknown>, subject: string): string {
  const changes: string[] = [];
  if (isNonEmptyString(input.name)) changes.push(`rename it to "${input.name}"`);
  if (isNonEmptyString(input.identifier)) changes.push(`change its identifier to "${input.identifier}"`);
  if (typeof input.active === 'boolean') changes.push(input.active ? 'turn it on' : 'turn it off');

  return changes.length > 0 ? `Update ${subject}: ${changes.join(', ')}` : `Update ${subject}`;
}

const SUBSCRIBER_FIELDS: Record<string, string> = {
  firstName: 'first name',
  lastName: 'last name',
  email: 'email',
  phone: 'phone number',
  locale: 'locale',
  timezone: 'timezone',
  avatar: 'avatar',
};

const PREFERENCE_CHANNELS: Record<string, string> = {
  email: 'email',
  sms: 'SMS',
  in_app: 'in-app',
  push: 'push',
  chat: 'chat',
  tool: 'tool',
};

function describeSubscriber(input: Record<string, unknown>, environmentName?: string): string {
  const subscriber = isNonEmptyString(input.subscriberId) ? `subscriber "${input.subscriberId}"` : 'this subscriber';

  return environmentName ? `${subscriber} in ${environmentName}` : subscriber;
}

/** Each field the change sets, with its value; an empty string clears it. Custom data is named, not shown. */
function describeSubscriberFields(input: Record<string, unknown>): string[] {
  const fields = Object.entries(SUBSCRIBER_FIELDS).flatMap(([key, label]) => {
    const value = input[key];
    if (value === '') return [`${label} (cleared)`];

    return isNonEmptyString(value) ? [`${label} "${value}"`] : [];
  });

  return typeof input.data === 'object' && input.data !== null ? [...fields, 'custom data'] : fields;
}

function describePreferences(input: Record<string, unknown>, subject: string): string {
  const channels = typeof input.channels === 'object' && input.channels !== null ? input.channels : {};
  const changes = Object.entries(channels).flatMap(([channel, enabled]) =>
    typeof enabled === 'boolean' ? [`turn ${enabled ? 'on' : 'off'} ${PREFERENCE_CHANNELS[channel] ?? channel}`] : []
  );
  const scope = isNonEmptyString(input.workflowId)
    ? `for workflow "${input.workflowId}"`
    : 'in their global preferences';
  const what = changes.length > 0 ? changes.join(', ') : 'change preferences';

  return `${what.charAt(0).toUpperCase()}${what.slice(1)} for ${subject}, ${scope}`;
}

/** The id of the integration a change targets, when it targets one. */
export function getApprovalIntegrationId({ input }: Pick<ApprovalChange, 'input'>): string | undefined {
  return isNonEmptyString(input?.integrationId) ? input.integrationId : undefined;
}

/**
 * What a change waiting for approval will do, in one line, from the arguments the Copilot chose. A change to a
 * subscriber names `environmentName`, the environment the turn acts in.
 */
export function describeCopilotChange(
  { toolName, input = {} }: ApprovalChange,
  integration?: CopilotApprovalIntegration,
  environmentName?: string
): string {
  const subject = describeSubject(integration);

  switch (normalizeToolName(toolName)) {
    case 'set_activity_tracking':
      return `Turn ${input.enabled === false ? 'off' : 'on'} activity tracking for ${subject}`;
    case 'set_primary_integration':
      return `Make ${subject} the primary integration of its channel`;
    case 'update_integration':
      // After an approved rename the integration carries its new name, which is not the name the change started from.
      return describeUpdate(input, integration?.name === input.name ? describeSubject() : subject);
    case 'create_subscriber': {
      const fields = describeSubscriberFields(input);
      // Without failIfExists the API updates a subscriber that already has this id.
      const upsert = input.failIfExists === true ? '' : ', or update it if it exists';
      const change = `Create ${describeSubscriber(input, environmentName)}${upsert}`;

      return fields.length > 0 ? `${change}: ${fields.join(', ')}` : change;
    }
    case 'update_subscriber': {
      const fields = describeSubscriberFields(input);
      const change = `Update ${describeSubscriber(input, environmentName)}`;

      return fields.length > 0 ? `${change}: set ${fields.join(', ')}` : change;
    }
    case 'update_subscriber_preferences':
      return describePreferences(input, describeSubscriber(input, environmentName));
    case 'request_subscriber_credential':
      return `Add a ${input.channel === 'chat' ? 'chat webhook' : 'push token'} for ${describeSubscriber(input, environmentName)}`;
    default:
      return `Run ${normalizeToolName(toolName).replace(/_/g, ' ')}`;
  }
}
