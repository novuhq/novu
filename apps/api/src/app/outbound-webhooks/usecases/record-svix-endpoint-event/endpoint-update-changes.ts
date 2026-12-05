import type { WebhookEndpointSettings, WebhookEndpointState } from '@novu/application-generic';
import { AuditActionEnum } from '@novu/shared';

/** An update with nothing else changed this soon after the endpoint was turned on or off belongs to that toggle. */
export const TOGGLE_UPDATE_WINDOW_MS = 60 * 1000;

/** The settings an update is compared by: all but whether the endpoint is on, which Svix reports with events of its own. */
export type ComparedEndpointSettings = Omit<WebhookEndpointSettings, 'disabled'>;

export type EndpointChange = {
  action: AuditActionEnum;
  before?: ComparedEndpointSettings;
  after?: ComparedEndpointSettings;
};

/**
 * What an `endpoint.updated` from Svix changed, from the endpoint's state before it and now: its settings, with their
 * values; its signing secret, as a rotation that never names the secret; or nothing but turning it on or off, which
 * records nothing here because the toggle's own event records it, whichever of the two arrives first. Anything else is
 * an update the endpoint doesn't show, such as its headers. With no state before it, or when Svix couldn't be read, it
 * is an update Novu can't describe.
 */
export function endpointUpdateChanges(
  previous: WebhookEndpointState | undefined,
  current: WebhookEndpointState | undefined,
  now: number
): EndpointChange[] {
  if (!previous || !current) {
    return [{ action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED }];
  }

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

  if (changes.length > 0) {
    return changes;
  }

  const isToggle =
    previous.settings.disabled !== current.settings.disabled ||
    (previous.toggledAt !== undefined && now - previous.toggledAt < TOGGLE_UPDATE_WINDOW_MS);

  return isToggle ? [] : [{ action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED }];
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
