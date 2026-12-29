import { Fragment } from 'react';
import type { IconType } from 'react-icons';
import { RiArrowRightUpLine, RiErrorWarningLine, RiHistoryLine, RiLock2Line, RiSearchLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { Button } from '@/components/primitives/button';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';

/** Where "What gets recorded" leads: that section of the docs' audit logs page. */
const RECORDED_EVENTS_DOCS_URL = 'https://docs.novu.co/platform/account/audit-logs#what-gets-recorded';

type IllustrationVariant = 'empty' | 'no-match' | 'error' | 'locked';

/** The three rows of the small log in each illustration: how long each bar is, and how strongly each row shows. */
const BAR_WIDTHS = [64, 82, 52];
const ROW_OPACITY: Record<IllustrationVariant, number[]> = {
  empty: [1, 0.6, 0.3],
  'no-match': [0.5, 0.5, 0.5],
  error: [0.6, 1, 0.6],
  locked: [1, 1, 1],
};

const ROW_TONES = {
  plain: { row: '', fill: 'bg-stroke-soft', pill: 'border border-stroke-soft bg-bg-weak' },
  muted: { row: '', fill: 'bg-bg-weak', pill: 'border border-bg-weak bg-bg-weak' },
  failed: { row: 'bg-error-lighter', fill: 'bg-error-lighter', pill: 'bg-error-lighter' },
};

function rowToneOf(variant: IllustrationVariant, index: number): keyof typeof ROW_TONES {
  if (variant === 'locked') {
    return 'muted';
  }

  return variant === 'error' && index === 1 ? 'failed' : 'plain';
}

const BADGES: Record<IllustrationVariant, IconType> = {
  empty: RiHistoryLine,
  'no-match': RiSearchLine,
  error: RiErrorWarningLine,
  locked: RiLock2Line,
};

const BADGE_TILE = 'border-stroke-soft bg-bg-white text-icon-strong';
const ERROR_BADGE_TILE =
  'border-error-lighter bg-bg-white bg-[linear-gradient(hsl(var(--error-lighter)),hsl(var(--error-lighter)))] text-error-base';

/** The design's outlined small button: 28px tall, with a soft shadow under its 1px ring. */
const STATE_BUTTON = 'rounded-[6px] border-0 px-2.5 shadow-[0_1px_3px_0_rgba(14,18,27,0.12)] ring-1 ring-stroke-soft';

/** A small log card with a badge in its corner, drawn the way the audit log's states show it. */
function AuditLogsIllustration({ variant, tag }: { variant: IllustrationVariant; tag?: string }) {
  const Badge = BADGES[variant];

  return (
    <div className="relative h-[132px] w-[216px] shrink-0" aria-hidden>
      <div className="border-stroke-soft bg-bg-weak absolute left-7 top-2.5 h-[70px] w-40 rounded-10 border" />
      <div className="border-stroke-soft bg-bg-white absolute left-4 top-5 flex w-[184px] flex-col rounded-10 border py-1 shadow-[0_16px_32px_-12px_rgba(14,18,27,0.05)]">
        {BAR_WIDTHS.map((barWidth, index) => {
          const tone = ROW_TONES[rowToneOf(variant, index)];

          return (
            <Fragment key={barWidth}>
              {index > 0 && <div className="bg-stroke-soft h-px self-stretch" />}
              <div
                className={cn('flex items-center gap-1.5 self-stretch px-2.5 py-[7px]', tone.row)}
                style={{ opacity: ROW_OPACITY[variant][index] }}
              >
                <span className={cn('size-2.5 shrink-0 rounded-full', tone.fill)} />
                <span className={cn('h-1.5 shrink-0 rounded-[3px]', tone.fill)} style={{ width: barWidth }} />
                <span className="flex-1" />
                <span className={cn('h-2.5 w-[34px] shrink-0 rounded-[3px]', tone.pill)} />
              </div>
            </Fragment>
          );
        })}
      </div>
      {tag && (
        <span className="border-stroke-soft bg-bg-white text-text-sub font-code shadow-md absolute left-1/2 top-[5px] inline-flex max-w-[200px] -translate-x-1/2 rounded-[6px] border px-2 py-1 text-[10px] font-medium leading-[normal]">
          <span className="truncate">{tag}</span>
        </span>
      )}
      <span
        className={cn(
          'shadow-md absolute left-44 top-[84px] flex size-8 items-center justify-center rounded-8 border',
          variant === 'error' ? ERROR_BADGE_TILE : BADGE_TILE
        )}
      >
        <Badge className="size-4" />
      </span>
    </div>
  );
}

/** The space the table would take, with the state centered in it. */
function StateArea({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[340px] flex-1 flex-col items-center justify-center gap-3 px-10 text-center">
      {children}
    </div>
  );
}

function StateLayout({
  variant,
  tag,
  title,
  description,
  action,
}: {
  variant: IllustrationVariant;
  tag?: string;
  title: string;
  description: string;
  action: React.ReactNode;
}) {
  return (
    <StateArea>
      <AuditLogsIllustration variant={variant} tag={tag} />
      <div className="flex w-[380px] max-w-full flex-col items-center gap-1">
        <h3 className="text-label-sm text-text-strong tracking-[-0.084px]">{title}</h3>
        <p className="text-paragraph-xs text-text-soft">{description}</p>
      </div>
      {action}
    </StateArea>
  );
}

/**
 * A text link with the design's ↗ arrow, for pages that open from a state. It uses the link button's root: the
 * `LinkButton` wrapper renders nothing for an `asChild` link without a leading icon.
 */
function StateLink({ children }: { children: React.ReactElement }) {
  return (
    <LinkButtonRoot asChild variant="gray" size="sm" className="text-label-xs">
      {children}
    </LinkButtonRoot>
  );
}

const LINK_ARROW = <RiArrowRightUpLine className="text-icon-sub size-3.5 shrink-0" />;

/**
 * No events in the chosen time range, with no other filter on. The log may hold older events, so the state names the
 * range and offers the longest one; at the longest range it says what gets recorded instead. `rangePhrase` names it
 * in a sentence, such as "in the last 30 days".
 */
export function AuditLogsEmptyState({
  rangePhrase,
  onShowLongest,
}: {
  rangePhrase: string;
  onShowLongest?: () => void;
}) {
  return (
    <StateLayout
      variant="empty"
      title={`No events ${rangePhrase}`}
      description={
        onShowLongest
          ? 'Try a longer time range.'
          : 'Changes to workflows, integrations, keys and members show up here as they happen.'
      }
      action={
        onShowLongest ? (
          <Button variant="secondary" mode="outline" size="2xs" className={STATE_BUTTON} onClick={onShowLongest}>
            Show the last 12 months
          </Button>
        ) : (
          <StateLink>
            <a href={RECORDED_EVENTS_DOCS_URL} target="_blank" rel="noopener noreferrer">
              What gets recorded
              {LINK_ARROW}
            </a>
          </StateLink>
        )
      }
    />
  );
}

export function AuditLogsNoMatchState({ tag, onClear }: { tag?: string; onClear: () => void }) {
  return (
    <StateLayout
      variant="no-match"
      tag={tag}
      title="No events match these filters"
      description="Try a wider date range, or remove a filter to see more."
      action={
        <Button variant="secondary" mode="outline" size="2xs" className={STATE_BUTTON} onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  );
}

/** The API doesn't take one of the filters, such as an old link's value it no longer knows. */
export function AuditLogsInvalidFilterState({ onClear }: { onClear: () => void }) {
  return (
    <StateLayout
      variant="no-match"
      title="This link has a filter we don’t recognize"
      description="Clear the filters to see the audit log, then set them again."
      action={
        <Button variant="secondary" mode="outline" size="2xs" className={STATE_BUTTON} onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  );
}

/** The IP filter holds something no IP address can match, so the log isn't asked. */
export function AuditLogsInvalidIpState({ ip, onClear }: { ip: string; onClear: () => void }) {
  return (
    <StateLayout
      variant="no-match"
      tag={ip}
      title="Not a valid IP address"
      description="Enter an IP address, or part of one, such as 74. or 2001:db8."
      action={
        <Button variant="secondary" mode="outline" size="2xs" className={STATE_BUTTON} onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  );
}

export function AuditLogsErrorState({ onRetry }: { onRetry: () => void }) {
  return (
    <StateLayout
      variant="error"
      title="Couldn’t load audit events"
      description="Try again in a moment."
      action={
        <Button variant="secondary" mode="outline" size="2xs" className={STATE_BUTTON} onClick={onRetry}>
          Try again
        </Button>
      }
    />
  );
}

export function AuditLogsNoAccessState({ organizationName }: { organizationName?: string }) {
  return (
    <StateLayout
      variant="locked"
      title="You don’t have access to audit logs"
      description={`Audit logs are visible to owners and admins. Ask an owner of ${
        organizationName || 'your organization'
      } to change your role.`}
      action={
        <StateLink>
          <Link to={ROUTES.SETTINGS_TEAM}>
            View team members
            {LINK_ARROW}
          </Link>
        </StateLink>
      }
    />
  );
}

/** Audit webhooks are part of Novu Cloud; a self-hosted install keeps its audit log in the tab and in the API. */
export function AuditWebhooksUnavailableState({ backTo }: { backTo: string }) {
  return (
    <StateLayout
      variant="locked"
      title="Audit webhooks aren’t available on this deployment"
      description="Audit webhooks are part of Novu Cloud. Your audit log is still in Audit logs and in the API."
      action={
        <StateLink>
          <Link to={backTo}>
            Back to audit logs
            {LINK_ARROW}
          </Link>
        </StateLink>
      }
    />
  );
}

/** The line under the oldest event shown: why there are no older events, such as their deletion after 12 months. */
export function AuditLogsListEnd({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-3 px-10 py-5">
      <span className="bg-stroke-soft h-px flex-1" />
      <span className="text-paragraph-xs text-text-soft flex items-center gap-1.5">
        <RiHistoryLine className="text-icon-soft size-3.5" />
        {label}
      </span>
      <span className="bg-stroke-soft h-px flex-1" />
    </div>
  );
}
