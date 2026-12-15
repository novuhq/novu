import type { WebhookEndpointSettings, WebhookEndpointState } from '@novu/application-generic';
import { AuditActionEnum } from '@novu/shared';

/** The settings an update is compared by: all but whether the endpoint is on, which Svix reports with events of its own. */
export type ComparedEndpointSettings = Omit<WebhookEndpointSettings, 'disabled'>;

export type EndpointChange = {
  action: AuditActionEnum;
  before?: ComparedEndpointSettings;
  after?: ComparedEndpointSettings;
};

/**
 * What an `endpoint.updated` from Svix changed that the endpoint shows, from its state before it and now: its settings,
 * with their values, and its signing secret, as a rotation that never names the secret. Empty when it shows neither,
 * such as the update Svix sends for turning the endpoint on or off, or one for its headers.
 */
export function endpointUpdateChanges(previous: WebhookEndpointState, current: WebhookEndpointState): EndpointChange[] {
  const before = comparedSettings(previous.settings);
  const after = comparedSettings(current.settings);
  const changes: EndpointChange[] = [];

  if (JSON.stringify(before) !== JSON.stringify(after)) {
    changes.push({ action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED, before, after });
  }

  if (
    previous.secretFingerprint &&
    current.secretFingerprint &&
    previous.secretFingerprint !== current.secretFingerprint
  ) {
    changes.push({ action: AuditActionEnum.WEBHOOK_ENDPOINT_SECRET_ROTATED });
  }

  return changes;
}

/** The compared settings, always in the same key order, so two of them compare as text. */
function comparedSettings(settings: WebhookEndpointSettings): ComparedEndpointSettings {
  return {
    url: settings.url,
    description: settings.description,
    filterTypes: settings.filterTypes,
    channels: settings.channels,
    rateLimit: settings.rateLimit,
  };
}
