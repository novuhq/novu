import { ENDPOINT_TYPES, isHiddenValue } from '@novu/shared';
import type { ChatIntegrationRow, CredentialRow } from './build-credential-groups';

/**
 * Whether Hide hid the credentials a row shows: one of its values reads `••••••`. Such a row draws hidden, with no
 * eye toggle, copy, edit or delete, whatever the member's settings say while they load.
 */
export function hasHiddenCredentials(row: CredentialRow): boolean {
  if (row.kind === 'readonly') {
    return isHiddenValue(row.value);
  }

  if (row.kind === 'editable') {
    return row.values.some(isHiddenValue);
  }

  return row.items.some((item) => Object.values(item.payload).some(isHiddenValue));
}

/**
 * Whether a chat card holds a single webhook URL, stored as a credential or as an endpoint. Hidden, it draws as one
 * value like the Email row; a list of credentials (Slack, Teams) draws as a Hidden block.
 */
export function isSingleWebhookCard(row: ChatIntegrationRow): boolean {
  const [item, ...rest] = row.items;

  return !!item && rest.length === 0 && (item.source === 'webhook' || item.endpointType === ENDPOINT_TYPES.WEBHOOK);
}
