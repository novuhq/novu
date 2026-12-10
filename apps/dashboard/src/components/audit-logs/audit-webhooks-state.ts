import type { AuditWebhookPortalToken } from '@/api/audit-logs';
import { responseStatusOf } from './audit-logs-errors';

/** Screens shown without asking for the portal: while access is checked, without access, or without webhooks. */
export type GateState = 'loading' | 'no-access' | 'unavailable';

export type PortalState = GateState | 'portal' | 'set-up' | 'error' | 'upgrade';

/** What the API says on a deployment without audit webhooks, such as a self-hosted one. */
const NOT_AVAILABLE_MESSAGE = 'not available on this deployment';

/**
 * The page's state from what the portal request answered. The plan, role and deployment are checked before it is
 * sent, so these answers are rare; each still gets its own screen, and only a failure worth retrying gets Try again.
 */
export function portalStateOf({ data, error }: { data?: AuditWebhookPortalToken; error: Error | null }): PortalState {
  if (data) {
    return 'portal';
  }

  if (!error) {
    return 'loading';
  }

  const status = responseStatusOf(error);

  if (status === 404) {
    return 'set-up';
  }

  if (status === 402) {
    return 'upgrade';
  }

  if (status === 403) {
    return 'no-access';
  }

  if (status === 400 && error.message.includes(NOT_AVAILABLE_MESSAGE)) {
    return 'unavailable';
  }

  return 'error';
}
