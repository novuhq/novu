import { AuditActorTypeEnum, AuditResourceTypeEnum, type IAuditEvent, type IEnvironment } from '@novu/shared';
import { AnimatePresence, motion } from 'motion/react';
import { RiArrowDownSLine, RiArrowUpSLine, RiCloseLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { Button } from '@/components/primitives/button';
import { CompactButton } from '@/components/primitives/button-compact';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { CopyButton } from '@/components/primitives/copy-button';
import { EnvironmentBranchIcon } from '@/components/primitives/environment-branch-icon';
import { NonModalSheet, SheetDescription, SheetTitle } from '@/components/primitives/sheet';
import { Skeleton } from '@/components/primitives/skeleton';
import { VisuallyHidden } from '@/components/primitives/visually-hidden';
import { useFetchAuditResourceSummary } from '@/hooks/use-fetch-audit-events';
import { buildRoute, ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { drawerStateOf } from './audit-event-drawer-state';
import { AuditEventPayload, CopyPayloadButton } from './audit-event-payload';
import { ActorAvatar, ResourceIcon } from './audit-log-cells';
import {
  auditActorInSentence,
  auditResourceName,
  describeAuditEvent,
  duplicatedFromOf,
  formatAuditAction,
  formatAuditActorName,
  formatAuditChangedField,
  formatAuditDetailLabel,
  formatAuditDetailValue,
  formatAuditResourceType,
  formatAuditSourceDetail,
  isChangeLabelDetail,
  isMergedUpdate,
  previousPrimaryOf,
  RESOURCE_DETAILS,
  summarizeUserAgent,
} from './audit-log-format';

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const HOUR_MINUTE = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

/** Changed fields shown in the details before "+N more". */
const VISIBLE_CHANGED_FIELDS = 2;

function atTime(value: string): string {
  const date = new Date(value);

  return `${DAY.format(date)} at ${TIME.format(date)}`;
}

type AuditEventDrawerProps = {
  event: IAuditEvent | undefined;
  isLoading: boolean;
  /** Why the event opened by a link couldn't be shown. */
  error: Error | null;
  onRetry: () => void;
  isOpen: boolean;
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  environments: IEnvironment[];
};

export function AuditEventDrawer({
  event,
  isLoading,
  error,
  onRetry,
  isOpen,
  onClose,
  onPrevious,
  onNext,
  environments,
}: AuditEventDrawerProps) {
  const state = drawerStateOf({ hasEvent: Boolean(event), isLoading, error });

  return (
    <NonModalSheet
      open={isOpen}
      onOpenChange={(open) => !open && onClose()}
      className="bg-bg-white flex w-full flex-col gap-0 p-0 sm:max-w-[560px]"
      hideCloseButton
      onOpenAutoFocus={(focusEvent) => focusEvent.preventDefault()}
    >
      <VisuallyHidden>
        <SheetTitle>Audit event</SheetTitle>
        <SheetDescription>Who made the change, from where, and what changed.</SheetDescription>
      </VisuallyHidden>
      <header className="border-stroke-soft bg-bg-weak flex items-center gap-2 border-b pb-2.75 pt-3 pl-5 pr-3">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          <span className="text-label-md text-text-strong truncate">
            {event ? formatAuditAction(event.action) : 'Audit event'}
          </span>
          {event && (
            <span className="text-text-soft font-code text-label-xs truncate tracking-[-0.24px]">{event.action}</span>
          )}
        </div>
        <CompactButton
          variant="ghost"
          size="md"
          icon={RiArrowUpSLine}
          onClick={onPrevious}
          disabled={!onPrevious}
          aria-label="Newer event"
        />
        <CompactButton
          variant="ghost"
          size="md"
          icon={RiArrowDownSLine}
          onClick={onNext}
          disabled={!onNext}
          aria-label="Older event"
        />
        <span className="bg-stroke-soft mx-1 h-4 w-px" />
        <CompactButton variant="ghost" size="md" icon={RiCloseLine} onClick={onClose} aria-label="Close" />
      </header>
      <div className="flex-1 overflow-y-auto">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={event?.id ?? state}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="flex flex-col gap-5 px-5 pb-6 pt-5 motion-reduce:transform-none motion-reduce:transition-none"
          >
            {event && <AuditEventDetail event={event} environments={environments} />}
            {state === 'loading' && <AuditEventDetailSkeleton />}
            {state === 'missing' && (
              <p className="text-paragraph-xs text-text-soft">This event is no longer in the audit log.</p>
            )}
            {state === 'error' && (
              <div className="flex flex-col items-start gap-2" role="alert">
                <p className="text-paragraph-xs text-text-soft">Couldn’t load this event.</p>
                <Button variant="secondary" mode="outline" size="2xs" onClick={onRetry}>
                  Try again
                </Button>
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </NonModalSheet>
  );
}

function AuditEventDetail({ event, environments }: { event: IAuditEvent; environments: IEnvironment[] }) {
  const { verb, object, suffix } = describeAuditEvent(event);
  const via = auditActorInSentence(event);
  const environment = event.environment
    ? (environments.find((candidate) => candidate._id === event.environment?.id) ??
      ({ name: event.environment.name } as IEnvironment))
    : undefined;
  const isMerged = isMergedUpdate(event);
  const payload = JSON.stringify(event, null, 2);
  const environmentSlug = environments.find((candidate) => candidate._id === event.environment?.id)?.slug;
  // A duplicated workflow's source opens in the editor of the environment the copy was made in.
  const sourceWorkflowPath =
    event.resource.type === AuditResourceTypeEnum.WORKFLOW && environmentSlug
      ? (id: string) => buildRoute(ROUTES.EDIT_WORKFLOW, { environmentSlug, workflowSlug: id })
      : undefined;

  return (
    <>
      <div className="flex items-start gap-3">
        <ActorAvatar event={event} size="md" />
        <div className="flex min-w-0 flex-col gap-1">
          <p className="text-label-sm text-text-sub wrap-anywhere">
            <span className="text-text-strong">{formatAuditActorName(event.actor)}</span>
            {via && <span className="text-text-soft"> {via}</span>}
            <span className="text-text-soft"> {verb}</span>
            {object && <span className="text-text-strong"> {object}</span>}
            {suffix && <span className="text-text-soft"> {suffix}</span>}
          </p>
          <div className="text-paragraph-xs text-text-soft flex flex-wrap items-center gap-1">
            <span>
              {isMerged && event.run
                ? `${DAY.format(new Date(event.run.firstSaveAt))} · ${HOUR_MINUTE.format(
                    new Date(event.run.firstSaveAt)
                  )} – ${HOUR_MINUTE.format(new Date(event.run.lastSaveAt))}`
                : atTime(event.occurredAt)}
            </span>
            {environment && (
              <>
                <span>·</span>
                <EnvironmentBranchIcon size="xs" mode="ghost" environment={environment} />
                <span className="text-feature">{environment.name}</span>
              </>
            )}
          </div>
        </div>
      </div>

      <Section title="Details">
        <dl className="divide-stroke-weak divide-y">
          <Row label="Event ID" value={event.id} code copy />
          <Row label="Event" value={event.action} code />
          <Row label="Actor" value={actorDescription(event)} />
          <Row label="Source" value={formatAuditSourceDetail(event)} />
          <Row
            label="Resource"
            value={
              <span className="flex min-w-0 items-center gap-1.5">
                <ResourceIcon type={event.resource.type} className="size-4 shrink-0 border-0 bg-transparent" />
                <span className="min-w-0 truncate" title={auditResourceName(event.resource)}>
                  {auditResourceName(event.resource)}
                </span>
                <span className="text-text-soft shrink-0 whitespace-nowrap">
                  {formatAuditResourceType(event.resource.type)}
                </span>
              </span>
            }
          />
          <Row label="Resource ID" value={event.resource.id} code copy />
          {event.resource.identifier && event.resource.identifier !== event.resource.id && (
            <Row label="Identifier" value={event.resource.identifier} code />
          )}
          <ResourceDetailRow label="Duplicated from" target={duplicatedFromOf(event)} pathOf={sourceWorkflowPath} />
          <ResourceDetailRow
            label="Replaced"
            target={previousPrimaryOf(event)}
            pathOf={(id) => buildRoute(ROUTES.INTEGRATIONS_UPDATE, { integrationId: id })}
          />
          {isMerged && event.run && (
            <>
              <Row label="Saves" value={`${event.run.saves}, merged into this event`} />
              <Row label="First save" value={atTime(event.run.firstSaveAt)} />
              <Row label="Last save" value={atTime(event.run.lastSaveAt)} />
            </>
          )}
          {event.changes.length > 0 && <Row label="Changed fields" value={changedFields(event)} code />}
          {Object.entries(event.details ?? {})
            .filter(([key]) => !RESOURCE_DETAILS.includes(key) && !isChangeLabelDetail(event, key))
            .map(([key, value]) => (
              <Row
                key={key}
                label={formatAuditDetailLabel(key)}
                value={<DetailValue lines={formatAuditDetailValue(key, value)} />}
              />
            ))}
          {event.ip && <Row label="IP address" value={event.ip} code />}
          {event.userAgent && <Row label="User agent" value={summarizeUserAgent(event.userAgent)} />}
        </dl>
      </Section>

      <Section title="Payload" action={<CopyPayloadButton payload={payload} />}>
        <AuditEventPayload payload={payload} />
      </Section>
    </>
  );
}

/**
 * A detail that names another resource, such as the workflow a duplicate copied or the integration that lost primary.
 * It links to that resource unless the log says it was deleted since.
 */
function ResourceDetailRow({
  label,
  target,
  pathOf,
}: {
  label: string;
  target: { id?: string; name: string } | undefined;
  pathOf?: (id: string) => string;
}) {
  const linkedPath = target?.id && pathOf ? pathOf(target.id) : undefined;
  const { data: summary, isLoading } = useFetchAuditResourceSummary(linkedPath && target?.id ? target.id : '');

  if (!target) {
    return null;
  }

  const path = linkedPath && !isLoading && !summary?.isDeleted ? linkedPath : undefined;

  return (
    <Row
      label={label}
      value={
        path ? (
          <LinkButtonRoot asChild variant="gray" size="sm" underline className="text-paragraph-xs min-w-0 truncate">
            <Link to={path}>{target.name}</Link>
          </LinkButtonRoot>
        ) : (
          target.name
        )
      }
    />
  );
}

function actorDescription(event: IAuditEvent): string {
  const name = formatAuditActorName(event.actor);

  if (event.actor.type === AuditActorTypeEnum.SECRET_KEY && event.environment?.name) {
    return `${name} · ${event.environment.name}`;
  }

  if (event.actor.type === AuditActorTypeEnum.UNKNOWN) {
    return 'Unknown, not reported to Novu';
  }

  if (event.actor.type === AuditActorTypeEnum.NOVU_SUPPORT && event.actor.actingAs) {
    return `${name}, signed in as ${event.actor.actingAs.name || event.actor.actingAs.email || 'a member'}`;
  }

  return event.actor.email && event.actor.name ? `${event.actor.name} (${event.actor.email})` : name;
}

function changedFields(event: IAuditEvent): string {
  const fields = event.changes.map((change) => formatAuditChangedField(change, event));
  const shown = fields.slice(0, VISIBLE_CHANGED_FIELDS).join(', ');
  const more = fields.length - VISIBLE_CHANGED_FIELDS;

  return more > 0 ? `${shown}, +${more} more` : shown;
}

/** A detail's value, one line per key for an object. */
function DetailValue({ lines }: { lines: string[] }) {
  if (lines.length === 1) {
    return <>{lines[0]}</>;
  }

  return (
    <span className="flex min-w-0 flex-col">
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="bg-bg-weak flex flex-col gap-0.5 rounded-10 p-1">
      <div className="flex min-h-6 items-center gap-2 py-0.5 pl-1">
        <span className="text-text-sub font-code text-label-xs flex-1 uppercase tracking-[-0.24px]">{title}</span>
        {action}
      </div>
      <div className="bg-bg-white overflow-hidden rounded-[6px] shadow-[0_0_0_1px_rgba(25,28,33,0.04),0_1px_2px_0_rgba(25,28,33,0.06),0_0_2px_0_rgba(0,0,0,0.08)]">
        {children}
      </div>
    </section>
  );
}

function Row({ label, value, code, copy }: { label: string; value: React.ReactNode; code?: boolean; copy?: boolean }) {
  return (
    <div className="group/row flex min-h-9 items-center gap-3 py-2 pl-3.5 pr-3">
      <dt className="text-paragraph-xs text-text-soft w-[104px] shrink-0">{label}</dt>
      <dd
        className={cn(
          'text-text-sub flex min-w-0 flex-1 items-center gap-1 break-all',
          code ? 'font-code text-label-xs tracking-[-0.24px]' : 'text-paragraph-xs'
        )}
      >
        {value}
        {copy && typeof value === 'string' && (
          <CopyButton
            valueToCopy={value}
            size="xs"
            className="p-0 opacity-0 transition-opacity duration-150 group-hover/row:opacity-100"
          />
        )}
      </dd>
    </div>
  );
}

function AuditEventDetailSkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <Skeleton className="size-8 rounded-full" />
        <div className="flex flex-1 flex-col gap-1.5">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-3 w-1/3" />
        </div>
      </div>
      <Skeleton className="h-64 w-full rounded-lg" />
      <Skeleton className="h-48 w-full rounded-lg" />
    </div>
  );
}
