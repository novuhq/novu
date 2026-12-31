import {
  AUDIT_EVENT_RETENTION_MONTHS,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  type IAuditEvent,
  type IAuditEventSummary,
  type IEnvironment,
} from '@novu/shared';
import type { IconType } from 'react-icons';
import { RiArrowDownSLine, RiArrowUpSLine, RiCloseLine, RiFilter3Line, RiHistoryLine } from 'react-icons/ri';
import { useHref, useLinkClickHandler } from 'react-router-dom';
import { Button } from '@/components/primitives/button';
import { CompactButton } from '@/components/primitives/button-compact';
import { CopyButton } from '@/components/primitives/copy-button';
import { EnvironmentBranchIcon } from '@/components/primitives/environment-branch-icon';
import { NonModalSheet, SheetDescription, SheetTitle } from '@/components/primitives/sheet';
import { Skeleton } from '@/components/primitives/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { VisuallyHidden } from '@/components/primitives/visually-hidden';
import type { AuditLogFilters } from '@/hooks/use-audit-logs-url-state';
import { useFetchAuditResourceSummary } from '@/hooks/use-fetch-audit-events';
import { cn } from '@/utils/ui';
import { AuditChangedFieldLines } from './audit-changed-field-lines';
import { changedFieldsCountLabel } from './audit-changed-fields';
import { drawerStateOf, useContentWhileClosing } from './audit-event-drawer-state';
import { AuditEventPayload, CopyPayloadButton } from './audit-event-payload';
import { AuditEventSaves } from './audit-event-saves';
import { auditSavesViewOf } from './audit-event-saves-view';
import { ActorAvatar, AuditName, OrganizationIcon, ResourceIcon } from './audit-log-cells';
import {
  auditHistoryIdOf,
  filterByActorOf,
  filterByEventOf,
  filterByIpOf,
  filterByScopeOf,
  filterBySourceOf,
} from './audit-log-filter-patches';
import {
  auditActorGoneLabelOf,
  auditActorInSentence,
  auditResourceGoneLabelOf,
  auditResourceName,
  describeAuditEvent,
  duplicatedFromOf,
  formatAuditAction,
  formatAuditActorName,
  formatAuditDetailLabel,
  formatAuditDetailValue,
  formatAuditResourceType,
  formatAuditSourceDetail,
  isChangeLabelDetail,
  isMergedUpdate,
  isOrganizationWide,
  previousPrimaryOf,
  RESOURCE_DETAILS,
  summarizeUserAgent,
  touchedEnvironmentsOf,
} from './audit-log-format';
import { auditResourcePathOf, eventResourcePathOf, linkedResourcePathOf } from './audit-resource-path';

const DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const TIME = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const HOUR_MINUTE = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });

function atTime(value: string): string {
  const date = new Date(value);

  return `${DAY.format(date)} at ${TIME.format(date)}`;
}

type AuditEventDrawerProps = {
  /** The event's row on the list's page, which names it while the whole event loads. */
  summary?: IAuditEventSummary;
  /** The whole event, with what changed. */
  event: IAuditEvent | undefined;
  isLoading: boolean;
  /** Why the whole event couldn't be read. */
  error: Error | null;
  onRetry: () => void;
  isOpen: boolean;
  onClose: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  environments: IEnvironment[];
  /** A detail's "Filter by…": narrows the log by its value, keeping the other filters, as the hover cards do. */
  onFilter: (patch: Partial<AuditLogFilters>) => void;
  /** The resource's "View history": its whole history, in place of the filters. */
  onViewHistory: (resourceId: string) => void;
  /** Gives focus back to where the drawer was opened from, such as the event's row, once it closes. */
  onReturnFocus?: () => boolean;
};

export function AuditEventDrawer({
  summary,
  event,
  isLoading,
  error,
  onRetry,
  isOpen,
  onClose,
  onPrevious,
  onNext,
  environments,
  onFilter,
  onViewHistory,
  onReturnFocus,
}: AuditEventDrawerProps) {
  // As it slides out, the drawer keeps what it showed: the page lets go of the event as soon as it closes.
  const shown = useContentWhileClosing({ summary, event, isLoading, error }, isOpen);
  const state = drawerStateOf({ hasEvent: Boolean(shown.event), isLoading: shown.isLoading, error: shown.error });
  // The header names the event from its row at once, while the rest waits for the whole event.
  const named = shown.event ?? shown.summary;

  return (
    <NonModalSheet
      open={isOpen}
      onOpenChange={(open) => !open && onClose()}
      className="bg-base flex w-full flex-col gap-0 p-0 sm:max-w-[560px]"
      hideCloseButton
      // Focus moves into the drawer, so Esc, Tab and screen readers land in it: on its title, not the sheet's edge,
      // which sends Tab round to the last control.
      onOpenAutoFocus={(focusEvent) => {
        focusEvent.preventDefault();
        focusDrawerStart(focusEvent.currentTarget);
      }}
      onCloseAutoFocus={(focusEvent) => {
        if (onReturnFocus?.()) {
          focusEvent.preventDefault();
        }
      }}
    >
      <VisuallyHidden>
        <SheetTitle>Audit event</SheetTitle>
        <SheetDescription>Who made the change, from where, and what changed.</SheetDescription>
      </VisuallyHidden>
      <header className="border-base bg-subtle flex items-center gap-2 border-b pb-2.75 pt-3 pl-5 pr-3">
        <div className="flex min-w-0 flex-1 items-baseline gap-2">
          {/* Where focus lands when the drawer opens: Tab goes on to its controls, Shift+Tab round to the last. */}
          <span
            data-drawer-focus-start=""
            tabIndex={-1}
            className="text-label-large-plus text-fg-base truncate outline-none"
          >
            {named ? formatAuditAction(named.action) : 'Audit event'}
          </span>
          {named && (
            <span className="text-fg-muted font-code text-label-xsmall-plus truncate tracking-[-0.24px]">
              {named.action}
            </span>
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
        <span className="bg-border-base mx-1 h-4 w-px" />
        <CompactButton variant="ghost" size="md" icon={RiCloseLine} onClick={onClose} aria-label="Close" />
      </header>
      <div className="flex-1 overflow-y-auto">
        {/* Each event rises in by CSS as it replaces the last: Motion's fades end on a frame that blinks. */}
        <div
          key={shown.event?.id ?? state}
          className="flex flex-col gap-5 px-5 pb-6 pt-5 animate-in fade-in-0 slide-in-from-bottom-1 duration-150 ease-out motion-reduce:animate-none"
        >
          {shown.event && (
            <AuditEventDetail
              event={shown.event}
              environments={environments}
              onFilter={onFilter}
              onViewHistory={onViewHistory}
            />
          )}
          {state === 'loading' && <AuditEventDetailSkeleton />}
          {state === 'missing' && (
            <div className="flex flex-col items-start gap-1">
              <p className="text-label-medium-plus text-fg-base">Event not found</p>
              <p className="text-paragraph-xsmall text-fg-muted">
                The link may be wrong, or the event is older than {AUDIT_EVENT_RETENTION_MONTHS} months.
              </p>
              <Button variant="secondary" mode="outline" size="2xs" className="mt-1" onClick={onClose}>
                Close
              </Button>
            </div>
          )}
          {state === 'error' && (
            <div className="flex flex-col items-start gap-2" role="alert">
              <p className="text-paragraph-xsmall text-fg-muted">Couldn’t load this event.</p>
              <Button variant="secondary" mode="outline" size="2xs" onClick={onRetry}>
                Try again
              </Button>
            </div>
          )}
        </div>
      </div>
    </NonModalSheet>
  );
}

/** Focuses the drawer's title, where its content starts. */
function focusDrawerStart(container: EventTarget | null): void {
  if (container instanceof HTMLElement) {
    (container.querySelector<HTMLElement>('[data-drawer-focus-start]') ?? container).focus({ preventScroll: true });
  }
}

/**
 * The sentence the drawer opens with: who did what, to what. The resource is struck out where the sentence names it,
 * when it's gone: most often as the object, or last, as a duplicate's copy.
 */
function EventSentence({ event }: { event: IAuditEvent }) {
  const { verb, object, suffix, resourceName } = describeAuditEvent(event);
  const via = auditActorInSentence(event);
  const goneLabel = auditResourceGoneLabelOf(event.resource);
  // A sentence that names the resource last has something else as its object, such as what a duplicate copied.
  const objectGoneLabel = !resourceName && object === auditResourceName(event.resource) ? goneLabel : undefined;

  return (
    <p className="text-label-medium-plus text-fg-subtle wrap-anywhere">
      <AuditName
        name={formatAuditActorName(event.actor)}
        goneLabel={auditActorGoneLabelOf(event.actor)}
        className="text-fg-base"
      />
      {via && <span className="text-fg-muted"> {via}</span>}
      <span className="text-fg-muted"> {verb}</span>
      {object && (
        <>
          {' '}
          <AuditName name={object} goneLabel={objectGoneLabel} className="text-fg-base" />
        </>
      )}
      {suffix && <span className="text-fg-muted"> {suffix}</span>}
      {resourceName && (
        <>
          {' '}
          <AuditName name={resourceName} goneLabel={goneLabel} className="text-fg-muted" />
        </>
      )}
    </p>
  );
}

function AuditEventDetail({
  event,
  environments,
  onFilter,
  onViewHistory,
}: {
  event: IAuditEvent;
  environments: IEnvironment[];
  onFilter: (patch: Partial<AuditLogFilters>) => void;
  onViewHistory: (resourceId: string) => void;
}) {
  const environment = event.environment
    ? (environments.find((candidate) => candidate._id === event.environment?.id) ??
      ({ name: event.environment.name } as IEnvironment))
    : undefined;
  const isMerged = isMergedUpdate(event);
  const savesView = auditSavesViewOf(event);
  const payload = JSON.stringify(event, null, 2);
  const environmentSlug = environments.find((candidate) => candidate._id === event.environment?.id)?.slug;
  const goneLabel = auditResourceGoneLabelOf(event.resource);
  const byIp = filterByIpOf(event);

  return (
    <>
      <div className="flex items-start gap-3">
        <ActorAvatar event={event} size="md" />
        <div className="flex min-w-0 flex-col gap-1">
          <EventSentence event={event} />
          <div className="text-paragraph-xsmall text-fg-muted flex flex-wrap items-center gap-1">
            <span>
              {isMerged && event.run
                ? `${DAY.format(new Date(event.run.firstSaveAt))} · ${HOUR_MINUTE.format(
                    new Date(event.run.firstSaveAt)
                  )} – ${HOUR_MINUTE.format(new Date(event.run.lastSaveAt))}`
                : atTime(event.occurredAt)}
            </span>
            <EventPlace event={event} environment={environment} />
          </div>
        </div>
      </div>

      <Section title="Details">
        <dl className="divide-neutral-100 divide-y">
          <Row label="Event ID" value={event.id} code copy />
          <Row
            label="Event"
            value={event.action}
            code
            actions={
              <RowAction
                icon={RiFilter3Line}
                label="Filter by event"
                onClick={() => onFilter(filterByEventOf(event))}
              />
            }
          />
          <Row
            label="Actor"
            value={<ActorDescription event={event} />}
            actions={
              <RowAction
                icon={RiFilter3Line}
                label="Filter by actor"
                onClick={() => onFilter(filterByActorOf(event))}
              />
            }
          />
          <Row
            label="Source"
            value={formatAuditSourceDetail(event)}
            actions={
              <RowAction
                icon={RiFilter3Line}
                label="Filter by source"
                onClick={() => onFilter(filterBySourceOf(event))}
              />
            }
          />
          <ScopeRow event={event} environments={environments} onFilter={onFilter} />
          <Row
            label="Resource"
            value={
              <span className="flex min-w-0 items-center gap-1.5">
                <ResourceIcon type={event.resource.type} className="size-4 shrink-0 border-0 bg-transparent" />
                <ResourceName
                  name={auditResourceName(event.resource)}
                  resourceId={event.resource.id}
                  path={eventResourcePathOf(event, environmentSlug)}
                  isDeleted={event.resource.isDeleted}
                  goneLabel={goneLabel}
                />
                <span className="text-fg-muted shrink-0 whitespace-nowrap">
                  {formatAuditResourceType(event.resource.type)}
                </span>
              </span>
            }
            actions={
              <RowAction
                icon={RiHistoryLine}
                label="View history"
                onClick={() => onViewHistory(auditHistoryIdOf(event.resource))}
              />
            }
          />
          <Row label="Resource ID" value={event.resource.id} code copy />
          {event.resource.identifier && event.resource.identifier !== event.resource.id && (
            <Row label="Identifier" value={event.resource.identifier} code />
          )}
          {/* A duplicate's source opens in the environment the copy was made in. */}
          <ResourceDetailRow
            label="Duplicated from"
            target={duplicatedFromOf(event)}
            type={event.resource.type}
            environmentSlug={environmentSlug}
          />
          <ResourceDetailRow
            label="Replaced"
            target={previousPrimaryOf(event)}
            type={AuditResourceTypeEnum.INTEGRATION}
            environmentSlug={environmentSlug}
          />
          {isMerged && event.run && (
            <>
              <Row label="Saves" value={`${event.run.saves}, merged into this event`} />
              <Row label="First save" value={atTime(event.run.firstSaveAt)} />
              <Row label="Last save" value={atTime(event.run.lastSaveAt)} />
            </>
          )}
          {Object.entries(event.details ?? {})
            .filter(([key]) => !RESOURCE_DETAILS.includes(key) && !isChangeLabelDetail(event, key))
            .map(([key, value]) => (
              <Row
                key={key}
                label={formatAuditDetailLabel(key)}
                value={<DetailValue lines={formatAuditDetailValue(key, value)} />}
              />
            ))}
          {event.ip && (
            <Row
              label="IP address"
              value={event.ip}
              code
              actions={byIp && <RowAction icon={RiFilter3Line} label="Filter by IP" onClick={() => onFilter(byIp)} />}
            />
          )}
          {event.userAgent && <Row label="User agent" value={summarizeUserAgent(event.userAgent)} />}
        </dl>
      </Section>

      {event.changes.length > 0 && (
        <Section
          title="Changed fields"
          action={
            <span className="text-paragraph-xsmall text-fg-muted pr-1">
              {changedFieldsCountLabel(event.changes)}
              {isMerged && event.run ? ` · net change of ${event.run.saves} saves` : ''}
            </span>
          }
        >
          <AuditChangedFieldLines changes={event.changes} event={event} />
        </Section>
      )}

      {savesView.kind !== 'none' && (
        <Section title="Saves">
          <AuditEventSaves view={savesView} event={event} />
        </Section>
      )}

      <Section title="Payload" action={<CopyPayloadButton payload={payload} />}>
        <AuditEventPayload payload={payload} />
      </Section>
    </>
  );
}

/** Where the event happened, in the drawer's heading: its environment, or Organization for an organization-wide event. */
function EventPlace({ event, environment }: { event: IAuditEvent; environment: IEnvironment | undefined }) {
  if (environment) {
    return (
      <>
        <span>·</span>
        <EnvironmentBranchIcon size="xs" mode="ghost" environment={environment} />
        <span className="text-feature">{environment.name}</span>
      </>
    );
  }

  return isOrganizationWide(event) ? (
    <>
      <span>·</span>
      <OrganizationIcon size="xs" />
      <span>Organization</span>
    </>
  ) : null;
}

/** The event's scope as a detail, named as the list's Scope column names it, with "Filter by scope" when it has one. */
function ScopeRow({
  event,
  environments,
  onFilter,
}: {
  event: IAuditEvent;
  environments: IEnvironment[];
  onFilter: (patch: Partial<AuditLogFilters>) => void;
}) {
  const byScope = filterByScopeOf(event);

  return (
    <Row
      label="Scope"
      value={<ScopeValue event={event} environments={environments} />}
      actions={byScope && <RowAction icon={RiFilter3Line} label="Filter by scope" onClick={() => onFilter(byScope)} />}
    />
  );
}

/**
 * The event's scope: the environment it happened in, Organization, or the environments it touched, such as those whose
 * value of a variable it changed.
 */
function ScopeValue({ event, environments }: { event: IAuditEvent; environments: IEnvironment[] }) {
  const touched = touchedEnvironmentsOf(event, environments);
  const place = event.environment ?? touched[0];

  if (!place) {
    return (
      <span className="flex min-w-0 items-center gap-1.5">
        <OrganizationIcon size="xs" />
        <span className="truncate">Organization</span>
      </span>
    );
  }

  const known = environments.find((candidate) => candidate._id === place.id);
  const name = event.environment
    ? (event.environment.name ?? known?.name ?? event.environment.id)
    : touched.map((item) => item.name).join(', ');

  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <EnvironmentBranchIcon size="xs" mode="ghost" environment={known ?? ({ name: place.name } as IEnvironment)} />
      <span className="truncate">{name}</span>
    </span>
  );
}

/**
 * A detail that names another resource, such as the workflow a duplicate copied or the integration that lost primary.
 * It links to that resource the way the Resource row does.
 */
function ResourceDetailRow({
  label,
  target,
  type,
  environmentSlug,
}: {
  label: string;
  target: { id?: string; name: string } | undefined;
  type: AuditResourceTypeEnum;
  environmentSlug: string | undefined;
}) {
  if (!target) {
    return null;
  }

  return (
    <Row
      label={label}
      value={
        <ResourceName
          name={target.name}
          resourceId={target.id}
          path={auditResourcePathOf({ ...target, type }, environmentSlug)}
        />
      }
    />
  );
}

/**
 * A resource's name, which links to the resource's page once the log says the resource is still there. It stays one
 * element as the link arrives, so the underline fades in under the name instead of the name being swapped. A resource
 * the read API found gone has no page: its name is struck through instead.
 */
function ResourceName({
  name,
  resourceId,
  path,
  isDeleted,
  goneLabel,
}: {
  name: string;
  resourceId?: string;
  path: string | undefined;
  /** Whether the read API found the resource gone; when it couldn't check, the log's summary decides. */
  isDeleted?: boolean;
  /** What the struck-out name says on hover, when the read API found the resource gone. */
  goneLabel?: string;
}) {
  // The summary is asked for only when the read API couldn't say: a link known from the start doesn't pop in.
  const needsSummary = isDeleted === undefined && Boolean(path && resourceId);
  const { data: summary, isError } = useFetchAuditResourceSummary(needsSummary ? (resourceId ?? '') : '');
  // A check that fails links nothing, even when an answer from before is still at hand.
  const linkedPath = linkedResourcePathOf(path, { isDeleted, summary: isError ? undefined : summary });
  const href = useHref(linkedPath ?? '');
  const followLink = useLinkClickHandler(linkedPath ?? '');

  if (goneLabel) {
    return <AuditName name={name} goneLabel={goneLabel} className="min-w-0 truncate" />;
  }

  return (
    // Without an address the anchor is plain text: it can't be focused and isn't announced as a link.
    <a
      href={linkedPath ? href : undefined}
      onClick={linkedPath ? followLink : undefined}
      title={name}
      className={cn(
        // The gray, underlined LinkButton, whose underline shows only once there is somewhere to go.
        'min-w-0 truncate underline underline-offset-[3px] outline-hidden transition duration-200 ease-out motion-reduce:transition-none',
        linkedPath ? 'decoration-current focus-visible:text-fg-base' : 'decoration-transparent'
      )}
    >
      {name}
    </a>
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

/** Who acted, in the Actor row. A person who has left is struck through, with their email still readable after it. */
function ActorDescription({ event }: { event: IAuditEvent }) {
  const goneLabel = auditActorGoneLabelOf(event.actor);

  if (!goneLabel) {
    return <>{actorDescription(event)}</>;
  }

  return (
    <span className="min-w-0">
      <AuditName name={formatAuditActorName(event.actor)} goneLabel={goneLabel} />
      {event.actor.email && event.actor.name ? ` (${event.actor.email})` : ''}
    </span>
  );
}

/** A detail's value, one line per key for an object or per item a publish changed. */
function DetailValue({ lines }: { lines: string[] }) {
  if (lines.length === 1) {
    return <>{lines[0]}</>;
  }

  return (
    <span className="flex min-w-0 flex-col">
      {/* Lines can repeat, as two published workflows with the same name do, so each is keyed by its place. */}
      {lines.map((line, index) => (
        <span key={index}>{line}</span>
      ))}
    </span>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="bg-subtle flex flex-col gap-0.5 rounded-10 p-1">
      <div className="flex min-h-6 items-center gap-2 py-0.5 pl-1">
        <span className="text-fg-subtle font-code text-label-xsmall-plus flex-1 uppercase tracking-[-0.24px]">
          {title}
        </span>
        {action}
      </div>
      <div className="bg-base overflow-hidden rounded-[6px] shadow-[0_0_0_1px_rgba(24,24,27,0.04),0_1px_2px_0_rgba(24,24,27,0.06),0_0_2px_0_rgba(0,0,0,0.08)]">
        {children}
      </div>
    </section>
  );
}

function Row({
  label,
  value,
  code,
  copy,
  actions,
}: {
  label: string;
  value: React.ReactNode;
  code?: boolean;
  copy?: boolean;
  /** What the row's value can do, such as "Filter by actor": shown at the row's end while it is hovered or focused. */
  actions?: React.ReactNode;
}) {
  return (
    <div className="group/row flex min-h-9 items-center gap-3 py-2 pl-3.5 pr-3">
      <dt className="text-paragraph-xsmall text-fg-muted w-[104px] shrink-0">{label}</dt>
      <dd
        className={cn(
          'text-fg-subtle flex min-w-0 flex-1 items-center gap-1 break-all',
          code ? 'font-code text-label-xsmall-plus tracking-[-0.24px]' : 'text-paragraph-xsmall'
        )}
      >
        {value}
        {copy && typeof value === 'string' && (
          <CopyButton
            valueToCopy={value}
            size="xs"
            className="p-0 opacity-0 transition-opacity duration-150 group-focus-within/row:opacity-100 group-hover/row:opacity-100"
          />
        )}
        {actions && (
          <span className="ml-auto flex shrink-0 items-center gap-0.5 pl-1 opacity-0 transition-opacity duration-150 ease-out group-focus-within/row:opacity-100 group-hover/row:opacity-100 motion-reduce:transition-none">
            {actions}
          </span>
        )}
      </dd>
    </div>
  );
}

/** A detail's action, drawn as the drawer's small icon buttons are, named by a tooltip as the hover cards name it. */
function RowAction({ icon, label, onClick }: { icon: IconType; label: string; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <CompactButton variant="ghost" size="md" icon={icon} onClick={onClick} aria-label={label} />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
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
