import { FeatureFlagsKeysEnum } from '@novu/shared';
import { Link } from 'react-router-dom';
import { IS_SELF_HOSTED } from '@/config';
import { useEnvironment } from '@/context/environment/hooks';
import { useAuditLogsGate } from '@/hooks/use-audit-logs-gate';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { buildRoute, ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { canPointToAuditWebhooks, INLINE_LINK_CLASS } from './audit-webhooks-links';

/**
 * Points from an environment's Webhooks page to the organization's audit log webhooks, so a SIEM is set up on the
 * right page. Audit webhooks cover the whole organization, while this page sends one environment's notification
 * events.
 */
export function AuditWebhooksPointer({ className }: { className?: string }) {
  const isAuditLogsEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_AUDIT_LOGS_ENABLED, false);
  const gate = useAuditLogsGate();
  const { currentEnvironment } = useEnvironment();

  if (
    !canPointToAuditWebhooks({ isSelfHosted: IS_SELF_HOSTED, isAuditLogsEnabled, gate: gate.state }) ||
    !currentEnvironment?.slug
  ) {
    return null;
  }

  return (
    <p
      className={cn(
        'text-paragraph-xsmall text-fg-muted',
        'animate-in fade-in-0 duration-150 ease-out motion-reduce:animate-none',
        className
      )}
    >
      Need a record of who changed what in your organization?{' '}
      <Link
        to={buildRoute(ROUTES.ACTIVITY_AUDIT_LOGS_WEBHOOKS, { environmentSlug: currentEnvironment.slug })}
        className={INLINE_LINK_CLASS}
      >
        Use audit log webhooks
      </Link>
      .
    </p>
  );
}
