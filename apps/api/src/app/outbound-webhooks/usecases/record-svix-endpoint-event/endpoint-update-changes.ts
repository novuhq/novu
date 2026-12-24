import {
  type WebhookEndpointSettings,
  type WebhookEndpointState,
  webhookSecretFingerprint,
} from '@novu/application-generic';
import { AuditActionEnum } from '@novu/shared';

/** The settings an update is compared by: all but whether the endpoint is on, which Svix reports with events of its own. */
export type ComparedEndpointSettings = Omit<WebhookEndpointSettings, 'disabled'>;

export type EndpointChange = {
  action: AuditActionEnum;
  before?: ComparedEndpointSettings;
  after?: ComparedEndpointSettings;
  /** Settings recorded only as changed, never with their values. */
  secretFields?: string[];
};

/**
 * An endpoint's URL as the audit log records it: its scheme, host, port and path. What else a URL can carry, a user and
 * password before the host, a query string or a fragment, can hold a key, such as Datadog's `?dd-api-key=`, so it is
 * never recorded.
 */
export function recordedEndpointUrl(url: string): string {
  const [address] = url.split(/[?#]/, 1);
  const schemeEnd = address.indexOf('//');

  if (schemeEnd === -1) {
    return address;
  }

  const hostStart = schemeEnd + 2;
  const pathStart = address.indexOf('/', hostStart);
  const authority = pathStart === -1 ? address.slice(hostStart) : address.slice(hostStart, pathStart);
  const host = authority.slice(authority.lastIndexOf('@') + 1);

  return `${address.slice(0, hostStart)}${host}${pathStart === -1 ? '' : address.slice(pathStart)}`;
}

/**
 * What an `endpoint.updated` from Svix changed that the endpoint shows, from its state before it and now: its settings,
 * with their values, and its signing secret, as a rotation that never names the secret. Empty when it shows neither,
 * such as the update Svix sends for turning the endpoint on or off, or one for its headers. A URL whose recorded part
 * stayed the same while the rest changed shows only that the URL changed.
 */
export function endpointUpdateChanges(previous: WebhookEndpointState, current: WebhookEndpointState): EndpointChange[] {
  const isUrlSecret =
    previous.settings.url !== current.settings.url &&
    recordedEndpointUrl(previous.settings.url) === recordedEndpointUrl(current.settings.url);
  const before = comparedSettings(previous.settings, isUrlSecret);
  const after = comparedSettings(current.settings, isUrlSecret);
  const changes: EndpointChange[] = [];

  if (JSON.stringify(before) !== JSON.stringify(after)) {
    changes.push({
      action: AuditActionEnum.WEBHOOK_ENDPOINT_UPDATED,
      before,
      after,
      ...(isUrlSecret ? { secretFields: ['url'] } : {}),
    });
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

/**
 * The compared settings, always in the same key order, so two of them compare as text. The URL is the part the audit
 * log records, or, when only the rest of it changed, a fingerprint of the whole URL, so the change is still seen.
 */
function comparedSettings(settings: WebhookEndpointSettings, isUrlSecret: boolean): ComparedEndpointSettings {
  return {
    url: isUrlSecret ? webhookSecretFingerprint(settings.url) : recordedEndpointUrl(settings.url),
    description: settings.description,
    filterTypes: settings.filterTypes,
    channels: settings.channels,
    rateLimit: settings.rateLimit,
  };
}
