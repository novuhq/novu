import { ENDPOINT_TYPES, isMaskedSecret } from '@novu/shared';
import type { ChatCredentialItem } from './build-credential-groups';
import { payloadToFields } from './credential-fields';
import { maskCredentialValue } from './mask-credential-value';

export function isToolWebhookItem(item: ChatCredentialItem): boolean {
  return item.source === 'endpoint' && item.endpointType === ENDPOINT_TYPES.TOOL_WEBHOOK;
}

/**
 * The mask the API returned in place of a stored secret, or `undefined` for a plain value. Sending the mask back
 * unchanged keeps the stored secret.
 */
export function getSavedSecret(value: string | undefined): string | undefined {
  return isMaskedSecret(value) ? value : undefined;
}

/**
 * A value the API masked shows as received: masking it again or "revealing" it would suggest the page holds the
 * secret. Any other value is partially masked until revealed.
 */
export function getCredentialDisplayValue(value: string, visible: boolean): string {
  return visible || isMaskedSecret(value) ? value : maskCredentialValue(value);
}

function getStringValues(record: object): string[] {
  return Object.values(record).flatMap((value) => {
    if (typeof value === 'string') {
      return [value];
    }

    return value && typeof value === 'object' ? getStringValues(value) : [];
  });
}

/** The values an item shows partially masked until the card's eye toggle reveals them. */
function getMaskedInBrowserValues(item: ChatCredentialItem): string[] {
  if (isToolWebhookItem(item)) {
    const { headers } = item.payload as { headers?: Record<string, string> };

    return Object.values(headers ?? {});
  }

  return payloadToFields(item.payload).map((field) => field.value);
}

/**
 * Whether a card's eye toggle has anything to reveal. Without API masks it shows whenever there are items, as it
 * always has; once the API masks the secrets, only when a value it would reveal is left.
 */
export function canRevealCredentialValues(items: ChatCredentialItem[]): boolean {
  const hasApiMask = items.some((item) => getStringValues(item.payload).some(isMaskedSecret));

  if (!hasApiMask) {
    return items.length > 0;
  }

  return items.some((item) =>
    getMaskedInBrowserValues(item).some((value) => value.length > 0 && !isMaskedSecret(value))
  );
}
