import {
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type IAuditEventSummary,
  type IAuditResourceSummary,
  type IEnvironment,
} from '@novu/shared';
import { formatDistanceToNow } from 'date-fns';
import { type ReactNode, useEffect, useRef, useState } from 'react';
import type { IconType } from 'react-icons';
import {
  RiArrowRightUpLine,
  RiCheckboxCircleFill,
  RiFileCopyLine,
  RiFilter3Line,
  RiHistoryLine,
  RiKey2Line,
} from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { NovuApiError } from '@/api/api.client';
import { Button, buttonVariants } from '@/components/primitives/button';
import { Root as LinkButtonRoot } from '@/components/primitives/button-link';
import { HoverCard, HoverCardContent, HoverCardPortal, HoverCardTrigger } from '@/components/primitives/hover-card';
import { Skeleton } from '@/components/primitives/skeleton';
import type { AuditLogFilters } from '@/hooks/use-audit-logs-url-state';
import { useFetchAuditResourceSummary } from '@/hooks/use-fetch-audit-events';
import { buildRoute, ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';
import { ActorAvatar, AuditName } from './audit-log-cells';
import {
  auditActionGroupOf,
  auditActorFilterValue,
  auditActorGoneLabelOf,
  auditResourceGoneLabelOf,
  auditResourceName,
  formatAuditAction,
  formatAuditActorDetail,
  formatAuditActorName,
  formatAuditRecordedOn,
  formatAuditResourceType,
  formatAuditRole,
  formatAuditSignIn,
} from './audit-log-format';
import { resourceIconFor } from './audit-log-icons';

type FilterHandler = (patch: Partial<AuditLogFilters>) => void;

type CardRow = { label: string; value: ReactNode; isMuted?: boolean };

/** The design's outlined small button: 28px tall, a 1px ring with a soft shadow, the label padded inside. */
const CARD_BUTTON =
  'h-7 gap-0.5 rounded-[6px] border-0 px-1.5 shadow-[0_1px_3px_0_rgba(14,18,27,0.12)] ring-1 ring-stroke-soft';

/**
 * A card that opens over the list while a cell is hovered, as the design draws the event card: 288px wide, under the
 * cell. Its clicks stay in the card: React bubbles them through the portal to the row, which would open the drawer.
 */
function AuditHoverCard({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  return (
    <HoverCard openDelay={300} closeDelay={100}>
      <HoverCardTrigger asChild>
        <span className="inline-flex min-w-0 max-w-full items-baseline">{trigger}</span>
      </HoverCardTrigger>
      <HoverCardPortal>
        <HoverCardContent
          side="bottom"
          align="start"
          sideOffset={10}
          className="border-stroke-soft bg-bg-white flex w-72 flex-col overflow-hidden rounded-10 p-0 shadow-[0_16px_32px_-12px_rgba(14,18,27,0.10)]"
          onClick={(clickEvent) => clickEvent.stopPropagation()}
        >
          {children}
        </HoverCardContent>
      </HoverCardPortal>
    </HoverCard>
  );
}

/** The card's head. A title that names something gone is struck through, and says why on hover. */
function CardHead({
  media,
  title,
  goneLabel,
  subtitle,
}: {
  media: ReactNode;
  title: string;
  goneLabel?: string;
  subtitle?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-2.5 px-3 py-2.5">
      {media}
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <AuditName
          name={title}
          goneLabel={goneLabel}
          className="text-label-sm text-text-strong truncate tracking-[-0.084px]"
        />
        {subtitle}
      </div>
    </div>
  );
}

function CardGlyph({ icon: Icon }: { icon: IconType }) {
  return (
    <span className="border-stroke-weak bg-bg-weak flex size-9 shrink-0 items-center justify-center rounded-8 border">
      <Icon className="text-icon-sub size-4" />
    </span>
  );
}

function CardRows({ rows }: { rows: CardRow[] }) {
  if (rows.length === 0) {
    return null;
  }

  return (
    <dl className="border-stroke-weak flex flex-col border-t py-1">
      {rows.map((row) => (
        <div key={row.label} className="flex items-start justify-between gap-3 px-3 py-[5px]">
          <dt className="text-paragraph-xs text-text-sub shrink-0">{row.label}</dt>
          <dd
            className={cn(
              'text-label-xs min-w-0 truncate text-right',
              row.isMuted ? 'text-text-soft' : 'text-text-strong'
            )}
          >
            {row.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function CardActions({ children }: { children: ReactNode }) {
  return <div className="border-stroke-weak bg-bg-weak flex items-start gap-2.5 border-t px-3 py-2">{children}</div>;
}

function CardButton({ icon = RiFilter3Line, label, onClick }: { icon?: IconType; label: string; onClick: () => void }) {
  return (
    <Button variant="secondary" mode="outline" size="2xs" leadingIcon={icon} className={CARD_BUTTON} onClick={onClick}>
      <span className="px-1">{label}</span>
    </Button>
  );
}

/** A value that is still loading, as tall as the text it stands for. */
const LOADING_VALUE = <Skeleton className="inline-block h-3 w-20 rounded align-middle" />;

const linkButton = buttonVariants({ variant: 'secondary', mode: 'outline', size: '2xs' });

/**
 * A page to open, drawn as the card's button with the design's ↗ arrow. It is a link styled like the button: the
 * Button primitive renders nothing for an `asChild` link without a leading icon.
 */
function OpenLink({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className={linkButton.root({ class: cn('relative flex items-center justify-center', CARD_BUTTON) })}>
      <span className="px-1">{label}</span>
      <RiArrowRightUpLine className={linkButton.icon()} />
    </Link>
  );
}

/** "Copy key": the icon turns into a check for a moment once the event's key is copied. */
function CopyKeyButton({ value }: { value: string }) {
  const [isCopied, setIsCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => () => clearTimeout(resetTimer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setIsCopied(true);
      clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setIsCopied(false), 1500);
    } catch {
      setIsCopied(false);
    }
  };

  return (
    <Button variant="secondary" mode="outline" size="2xs" className={CARD_BUTTON} onClick={() => void copy()}>
      {/* The icon zooms in as it swaps, by CSS: Motion's fades end on a frame that blinks. */}
      <span
        key={isCopied ? 'copied' : 'copy'}
        className="flex size-4 items-center justify-center animate-in fade-in-0 zoom-in-50 duration-150 ease-out motion-reduce:animate-none"
      >
        {isCopied ? <RiCheckboxCircleFill className="text-success size-4" /> : <RiFileCopyLine className="size-4" />}
      </span>
      <span className="px-1">Copy key</span>
    </Button>
  );
}

/** What kind of event this is: its name and key, its group in the Event filter, and where such events are kept. */
export function AuditEventHoverCard({
  event,
  onFilter,
  children,
}: {
  event: IAuditEventSummary;
  onFilter: FilterHandler;
  children: ReactNode;
}) {
  const category = auditActionGroupOf(event.action);
  const rows: CardRow[] = [
    ...(category ? [{ label: 'Category', value: category }] : []),
    { label: 'Recorded on', value: formatAuditRecordedOn(event) },
  ];

  return (
    <AuditHoverCard trigger={children}>
      <CardHead
        media={<CardGlyph icon={resourceIconFor(event.resource.type)} />}
        title={formatAuditAction(event.action)}
        subtitle={
          <span className="text-text-sub font-code truncate text-[11px] font-medium leading-4">{event.action}</span>
        }
      />
      <CardRows rows={rows} />
      <CardActions>
        <CardButton label="Filter by event" onClick={() => onFilter({ actions: [event.action] })} />
        <CopyKeyButton value={event.action} />
      </CardActions>
    </AuditHoverCard>
  );
}

type ActorCard = {
  media: ReactNode;
  title: string;
  /** Why the title is struck through: the person has left the organization. */
  goneLabel?: string;
  subtitle?: string;
  rows: CardRow[];
  apiKeysPath?: string;
};

function withRole(name: string, role: string | undefined): string {
  return role ? `${name} · ${formatAuditRole(role)}` : name;
}

/** A secret key: the environment it belongs to, who created it and its last four characters. */
function secretKeyCard(event: IAuditEventSummary, environments: IEnvironment[]): ActorCard {
  const { actor } = event;
  const environment = environments.find((candidate) => candidate._id === event.environment?.id);
  const environmentName = event.environment?.name ?? environment?.name;
  const createdBy = actor.createdBy?.name || actor.createdBy?.email;

  return {
    media: <CardGlyph icon={RiKey2Line} />,
    title: 'Secret key',
    subtitle: environmentName ? `${environmentName} environment` : undefined,
    rows: [
      ...(createdBy ? [{ label: 'Created by', value: createdBy }] : []),
      ...(actor.keyLast4 ? [{ label: 'Key', value: `…${actor.keyLast4}` }] : []),
    ],
    apiKeysPath: environment?.slug ? buildRoute(ROUTES.API_KEYS, { environmentSlug: environment.slug }) : undefined,
  };
}

/**
 * A person, with the role they had when they acted. Signed in to the dashboard they act as themselves; through MCP or
 * the Copilot, those act as them.
 */
function memberCard(event: IAuditEventSummary): ActorCard {
  const { actor, source } = event;
  const name = formatAuditActorName(actor);
  const signedInWith = { label: 'Signed in with', value: formatAuditSignIn(source) };
  const rows: CardRow[] =
    source === AuditSourceEnum.DASHBOARD
      ? [...(actor.role ? [{ label: 'Role', value: formatAuditRole(actor.role) }] : []), signedInWith]
      : [
          { label: 'Acting as', value: withRole(name, actor.role) },
          signedInWith,
          // MCP requests don't say which client app sent them.
          ...(source === AuditSourceEnum.MCP ? [{ label: 'Client app', value: 'Not recorded', isMuted: true }] : []),
        ];

  return {
    media: <ActorAvatar event={event} size="lg" />,
    title: name,
    goneLabel: auditActorGoneLabelOf(actor),
    subtitle: [actor.email, formatAuditActorDetail(event)].filter(Boolean).join(' · ') || undefined,
    rows,
  };
}

function novuSupportCard(event: IAuditEventSummary): ActorCard {
  const { actingAs } = event.actor;
  const actingAsName = actingAs?.name || actingAs?.email;

  return {
    media: <ActorAvatar event={event} size="lg" />,
    title: formatAuditActorName(event.actor),
    subtitle: formatAuditActorDetail(event),
    rows: [
      ...(actingAsName ? [{ label: 'Acting as', value: withRole(actingAsName, actingAs?.role) }] : []),
      { label: 'Signed in with', value: formatAuditSignIn(event.source) },
    ],
  };
}

function actorCardOf(event: IAuditEventSummary, environments: IEnvironment[]): ActorCard {
  switch (event.actor.type) {
    case AuditActorTypeEnum.SECRET_KEY:
      return secretKeyCard(event, environments);
    case AuditActorTypeEnum.MEMBER:
      return memberCard(event);
    case AuditActorTypeEnum.NOVU_SUPPORT:
      return novuSupportCard(event);
    default:
      return {
        media: <ActorAvatar event={event} size="lg" />,
        title: formatAuditActorName(event.actor),
        subtitle: formatAuditActorDetail(event),
        rows: [],
      };
  }
}

/** Who acted, as they were when they did: a person, a secret key, Novu support, a service or Unknown. */
export function AuditActorHoverCard({
  event,
  environments,
  onFilter,
  children,
}: {
  event: IAuditEventSummary;
  environments: IEnvironment[];
  onFilter: FilterHandler;
  children: ReactNode;
}) {
  const card = actorCardOf(event, environments);

  return (
    <AuditHoverCard trigger={children}>
      <CardHead
        media={card.media}
        title={card.title}
        goneLabel={card.goneLabel}
        subtitle={card.subtitle && <span className="text-paragraph-xs text-text-sub truncate">{card.subtitle}</span>}
      />
      <CardRows rows={card.rows} />
      <CardActions>
        <CardButton label="Filter by actor" onClick={() => onFilter({ actor: auditActorFilterValue(event.actor) })} />
        {card.apiKeysPath && <OpenLink to={card.apiKeysPath} label="Open API keys" />}
      </CardActions>
    </AuditHoverCard>
  );
}

/** The environments a resource's changes were made in, named as the switcher names them now, in its order. */
function environmentNamesOf(summary: IAuditResourceSummary, environments: IEnvironment[]): string[] {
  const position = (id: string) => {
    const index = environments.findIndex((candidate) => candidate._id === id);

    return index < 0 ? environments.length : index;
  };

  return [...summary.environments]
    .sort((a, b) => position(a.id) - position(b.id))
    .map((environment) => environments.find((candidate) => candidate._id === environment.id)?.name ?? environment.name)
    .filter((name): name is string => Boolean(name));
}

/**
 * A workflow opens in the editor of the environment the event was in, unless it is gone: as the read API marked it
 * with the row, so "Open workflow" never shows for a deleted one, or else as the log's summary says.
 */
function workflowPathOf(
  event: IAuditEventSummary,
  environments: IEnvironment[],
  summary: IAuditResourceSummary | undefined
): string | undefined {
  const environmentSlug = environments.find((candidate) => candidate._id === event.environment?.id)?.slug;
  const isDeleted = event.resource.isDeleted ?? summary?.isDeleted ?? event.action.endsWith('.deleted');

  if (event.resource.type !== AuditResourceTypeEnum.WORKFLOW || !environmentSlug || isDeleted) {
    return undefined;
  }

  return buildRoute(ROUTES.EDIT_WORKFLOW, { environmentSlug, workflowSlug: event.resource.id });
}

/**
 * The card's body mounts only while the card is open, so the log is asked about the resource when someone hovers it,
 * and the answer is kept for a minute.
 */
function ResourceCardBody({
  event,
  environments,
  onViewHistory,
}: {
  event: IAuditEventSummary;
  environments: IEnvironment[];
  onViewHistory: (resourceId: string) => void;
}) {
  const { resource } = event;
  const { data: summary, isPending, isFetching, error, refetch } = useFetchAuditResourceSummary(resource.id);
  // A resource the log has nothing about answers 404: no history, not a failure.
  const hasFailed = Boolean(error) && !(error instanceof NovuApiError && error.status === 404);
  const isLoading = isPending || (hasFailed && isFetching);
  const environmentNames = summary ? environmentNamesOf(summary, environments) : [];
  let lastChange: ReactNode = '—';

  if (isLoading) {
    lastChange = LOADING_VALUE;
  } else if (hasFailed) {
    lastChange = <SummaryLoadError onRetry={() => refetch()} />;
  } else if (summary) {
    lastChange = formatDistanceToNow(new Date(summary.lastChangedAt), { addSuffix: true });
  }

  const rows: CardRow[] = [
    ...(isLoading || environmentNames.length > 0
      ? [{ label: 'Environments', value: isLoading ? LOADING_VALUE : environmentNames.join(', ') }]
      : []),
    { label: 'Last change', value: lastChange },
  ];
  // A workflow's history is found by its identifier, so it covers the workflow in every environment.
  const historyId =
    resource.type === AuditResourceTypeEnum.WORKFLOW && resource.identifier ? resource.identifier : resource.id;
  const workflowPath = workflowPathOf(event, environments, summary);

  return (
    <>
      <CardHead
        media={<CardGlyph icon={resourceIconFor(resource.type)} />}
        title={auditResourceName(resource)}
        goneLabel={auditResourceGoneLabelOf(resource)}
        subtitle={
          <span className="text-paragraph-xs text-text-sub truncate">{formatAuditResourceType(resource.type)}</span>
        }
      />
      <CardRows rows={rows} />
      <CardActions>
        <CardButton icon={RiHistoryLine} label="View history" onClick={() => onViewHistory(historyId)} />
        {workflowPath && <OpenLink to={workflowPath} label="Open workflow" />}
      </CardActions>
    </>
  );
}

/** The resource card's history, when it couldn't be read, with a way to try again. */
function SummaryLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="text-text-soft font-normal">Couldn’t load</span>
      <LinkButtonRoot variant="gray" size="sm" underline className="text-label-xs" onClick={onRetry}>
        Try again
      </LinkButtonRoot>
    </span>
  );
}

/** What an event is about: the resource's name and type, where its changes were made and when it last changed. */
export function AuditResourceHoverCard({
  event,
  environments,
  onViewHistory,
  children,
}: {
  event: IAuditEventSummary;
  environments: IEnvironment[];
  /** "View history": the resource's whole history, in place of the filters. */
  onViewHistory: (resourceId: string) => void;
  children: ReactNode;
}) {
  return (
    <AuditHoverCard trigger={children}>
      <ResourceCardBody event={event} environments={environments} onViewHistory={onViewHistory} />
    </AuditHoverCard>
  );
}

const TIME_CARD_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const TIME_CARD_UTC_DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});
const TIME_CARD_LOCAL = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  timeZoneName: 'shortOffset',
});
const TIME_CARD_UTC = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
  timeZone: 'UTC',
});

/** When an event happened: its day, the time here and in UTC (with UTC's day when it differs), and how long ago. */
export function AuditTimeHoverCard({ date, children }: { date: Date; children: ReactNode }) {
  const day = TIME_CARD_DAY.format(date);
  const utcDay = TIME_CARD_UTC_DAY.format(date);
  const utcTime = TIME_CARD_UTC.format(date);

  return (
    <AuditHoverCard trigger={children}>
      <div className="bg-bg-weak flex items-start px-3 pb-2 pt-2.5">
        <span className="text-label-xs text-text-strong">{day}</span>
      </div>
      <CardRows
        rows={[
          { label: 'Local', value: TIME_CARD_LOCAL.format(date) },
          { label: 'UTC', value: utcDay === day ? utcTime : `${utcDay.replace(/, \d{4}$/, '')}, ${utcTime}` },
          { label: 'Relative', value: formatDistanceToNow(date, { addSuffix: true }) },
        ]}
      />
    </AuditHoverCard>
  );
}
