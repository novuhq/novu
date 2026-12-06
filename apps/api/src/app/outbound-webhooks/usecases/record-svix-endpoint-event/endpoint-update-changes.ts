import type { WebhookEndpointSettings, WebhookEndpointState } from '@novu/application-generic';
import { AuditActionEnum } from '@novu/shared';

/**
 * How long one of the two events Svix sends for turning an endpoint on or off waits for the other: they arrive within
 * milliseconds of each other, or seconds apart when Svix delivers one again.
 */
export const TOGGLE_UPDATE_WINDOW_MS = 10 * 1000;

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

  return isToggleUpdate(previous, current, now) ? [] : [{ action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED }];
}

/**
 * Whether an update is the one Svix sends with turning the endpoint on or off: it shows the endpoint turned on or off
 * when it comes before the toggle's own event, or it is the first update after that event. Each toggle is matched with
 * one update, so an update made right after it, such as to the endpoint's headers, is still recorded.
 */
function isToggleUpdate(previous: WebhookEndpointState, current: WebhookEndpointState, now: number): boolean {
  return previous.settings.disabled !== current.settings.disabled || isWithinToggleWindow(previous.toggledAt, now);
}

export function isWithinToggleWindow(at: number | undefined, now: number): boolean {
  return at !== undefined && now - at < TOGGLE_UPDATE_WINDOW_MS;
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
