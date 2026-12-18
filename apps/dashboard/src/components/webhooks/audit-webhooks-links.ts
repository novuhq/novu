import type { AuditLogsGate } from '@/hooks/use-audit-logs-gate';

/** An inline text link, underlined so it reads as one inside a sentence. */
export const INLINE_LINK_CLASS =
  'text-text-sub underline underline-offset-[3px] transition-colors duration-200 ease-out hover:text-text-strong motion-reduce:transition-none';

/**
 * Whether an environment's Webhooks page points to the organization's audit log webhooks: only where they can be used,
 * on Cloud, for owners and admins of an organization whose plan and flag include audit logs.
 */
export function canPointToAuditWebhooks({
  isSelfHosted,
  isAuditLogsEnabled,
  gate,
}: {
  isSelfHosted: boolean;
  isAuditLogsEnabled: boolean;
  gate: AuditLogsGate['state'];
}): boolean {
  return !isSelfHosted && isAuditLogsEnabled && gate === 'open';
}
