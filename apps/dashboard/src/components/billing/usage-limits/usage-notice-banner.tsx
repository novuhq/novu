import { USAGE_LIMITS_DASHBOARD_PATH } from '@novu/shared';
import type { ReactNode } from 'react';
import { RiArrowRightSLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { UPGRADE_CTA_LABEL, usePlanUpgradeClick } from '@/components/billing/use-plan-upgrade-click';
import { NoticeStrip, type NoticeTone, noticeActionClassName } from '@/components/notice-strip';
import { LinkButton, Icon as LinkButtonIcon } from '@/components/primitives/button-link';
import { useContactSupport } from '@/hooks/use-contact-support';
import { formatShortDate } from '@/utils/format-date';
import { isNearingOverageLimit, OVERAGE_WARNING_RATIO } from './usage-limits-view';
import { useUsageLimitsView } from './use-usage-limits-view';

const OVERAGE_WARNING_PERCENT = Math.round(OVERAGE_WARNING_RATIO * 100);

type UsageNoticeStripProps = {
  tone: NoticeTone;
  message: string;
  primaryAction?: ReactNode;
};

function UsageNoticeStrip({ tone, message, primaryAction }: UsageNoticeStripProps) {
  const contactSupport = useContactSupport();

  return (
    <NoticeStrip
      tone={tone}
      actions={[
        primaryAction,
        <LinkButton
          key="contact-support"
          variant="modifiable"
          size="sm"
          className={noticeActionClassName(tone)}
          onClick={contactSupport}
        >
          Contact support
        </LinkButton>,
      ].filter(Boolean)}
    >
      {message}
    </NoticeStrip>
  );
}

function EditLimitsAction({ tone }: { tone: NoticeTone }) {
  return (
    // `asChild` keeps only the first child, so the icon goes inside the link instead of `trailingIcon`.
    <LinkButton asChild variant="modifiable" size="sm" className={noticeActionClassName(tone)}>
      <Link to={USAGE_LIMITS_DASHBOARD_PATH}>
        Edit limits
        <LinkButtonIcon as={RiArrowRightSLine} />
      </Link>
    </LinkButton>
  );
}

function PaidUsagePausedBanner({ canEdit }: { canEdit: boolean }) {
  return (
    <UsageNoticeStrip
      tone="error"
      message="You've hit your usage limit. Your included usage and allowed overages have been fully used. New workflow runs are currently paused."
      primaryAction={canEdit && <EditLimitsAction tone="error" />}
    />
  );
}

function NearingUsageLimitBanner({ canEdit }: { canEdit: boolean }) {
  return (
    <UsageNoticeStrip
      tone="warning"
      message={`You're nearing your usage limit. You've used ${OVERAGE_WARNING_PERCENT}% of your allowed overages. New workflow runs will pause when you reach the limit.`}
      primaryAction={canEdit && <EditLimitsAction tone="warning" />}
    />
  );
}

function FreeUsagePausedBanner({ resetsAt }: { resetsAt: string | null }) {
  const planUpgradeClick = usePlanUpgradeClick('workflow-runs-paused-banner', 'workflow_runs_paused');
  const resetSuffix = resetsAt ? ` on ${formatShortDate(resetsAt)}` : '';

  return (
    <UsageNoticeStrip
      tone="error"
      message={`You've used all workflow runs included in your plan. New workflow runs are paused until your usage resets${resetSuffix}.`}
      primaryAction={
        <LinkButton
          variant="modifiable"
          size="sm"
          className={noticeActionClassName('error')}
          trailingIcon={RiArrowRightSLine}
          onClick={planUpgradeClick}
        >
          {UPGRADE_CTA_LABEL}
        </LinkButton>
      }
    />
  );
}

function TrialUsagePausedBanner() {
  const planUpgradeClick = usePlanUpgradeClick('trial-workflow-runs-paused-banner', 'trial_workflow_runs_paused');

  return (
    <UsageNoticeStrip
      tone="error"
      message="You've used all workflow runs included in your trial. New workflow runs are paused. Upgrade to keep sending."
      primaryAction={
        <LinkButton
          variant="modifiable"
          size="sm"
          className={noticeActionClassName('error')}
          trailingIcon={RiArrowRightSLine}
          onClick={planUpgradeClick}
        >
          {UPGRADE_CTA_LABEL}
        </LinkButton>
      }
    />
  );
}

/**
 * Org-wide, non-dismissible notice shown to every member while new workflow runs are paused, or while a plan that
 * pauses at its limit is nearing it.
 */
export function UsageNoticeBanner() {
  const view = useUsageLimitsView();

  if (!view) {
    return null;
  }

  const { pausedPlan } = view;

  switch (pausedPlan) {
    case 'free':
      return <FreeUsagePausedBanner resetsAt={view.usage.resetsAt} />;
    case 'trial':
      return <TrialUsagePausedBanner />;
    case 'paid':
      return <PaidUsagePausedBanner canEdit={view.canEdit} />;
    case null:
      return isNearingOverageLimit(view) ? <NearingUsageLimitBanner canEdit={view.canEdit} /> : null;
    default: {
      const exhaustiveCheck: never = pausedPlan;

      return exhaustiveCheck;
    }
  }
}
