import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { sanitizeLogId } from './agent-request-log.util';

/** What an agent webhook row says the webhook was: the platform's event type and, when it has one, its event id. */
export interface AgentWebhookEventDescription {
  eventType: string;
  eventId?: string;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 && value.length <= 100 ? value : undefined;
}

function parseJson(value: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(value));
  } catch {
    return undefined;
  }
}

function describeSlack(body: Record<string, unknown>): AgentWebhookEventDescription {
  if (body.type === 'event_callback') {
    return {
      eventType: asString(asRecord(body.event)?.type) ?? 'event_callback',
      eventId: sanitizeLogId(body.event_id),
    };
  }

  const interaction = typeof body.payload === 'string' ? parseJson(body.payload) : undefined;
  if (interaction) {
    return {
      eventType: asString(interaction.type) ?? 'interaction',
      eventId: sanitizeLogId(interaction.trigger_id),
    };
  }

  if (asString(body.command)) {
    return { eventType: 'slash_command', eventId: sanitizeLogId(body.trigger_id) };
  }

  return { eventType: asString(body.type) ?? 'webhook' };
}

function describeTeams(body: Record<string, unknown>): AgentWebhookEventDescription {
  return { eventType: asString(body.type) ?? 'activity', eventId: sanitizeLogId(body.id) };
}

function describeTelegram(body: Record<string, unknown>): AgentWebhookEventDescription {
  // An update carries `update_id` plus exactly one field naming what happened (`message`, `callback_query`, …).
  const kind = Object.keys(body).find((key) => key !== 'update_id');

  return { eventType: kind ?? 'update', eventId: sanitizeLogId(body.update_id) };
}

function describeWhatsApp(body: Record<string, unknown>): AgentWebhookEventDescription {
  const entry = asRecord(Array.isArray(body.entry) ? body.entry[0] : undefined);
  const change = asRecord(Array.isArray(entry?.changes) ? entry.changes[0] : undefined);
  const value = asRecord(change?.value);
  const message = asRecord(Array.isArray(value?.messages) ? value.messages[0] : undefined);
  const status = asRecord(Array.isArray(value?.statuses) ? value.statuses[0] : undefined);

  if (message) {
    return { eventType: 'messages', eventId: sanitizeLogId(message.id) };
  }

  if (status) {
    return { eventType: 'statuses', eventId: sanitizeLogId(status.id) };
  }

  return { eventType: asString(change?.field) ?? 'webhook' };
}

/** Reads a webhook's event type and id from its parsed body, for the row's path and transaction id. */
export function describeAgentWebhookEvent(platform: string, body: unknown): AgentWebhookEventDescription {
  const record = asRecord(body);
  if (!record) {
    return { eventType: 'webhook' };
  }

  switch (platform) {
    case AgentPlatformEnum.SLACK:
      return describeSlack(record);
    case AgentPlatformEnum.TEAMS:
      return describeTeams(record);
    case AgentPlatformEnum.TELEGRAM:
      return describeTelegram(record);
    case AgentPlatformEnum.WHATSAPP:
      return describeWhatsApp(record);
    default:
      return { eventType: asString(record.type) ?? asString(record.event) ?? 'webhook' };
  }
}
