import { AuditActorTypeEnum, AuditSourceEnum, type IAuditEvent, type IEnvironment } from '@novu/shared';
import type { ComponentType } from 'react';
import type { IconType } from 'react-icons';
import {
  RiBuildingLine,
  RiCodeSSlashLine,
  RiCustomerService2Line,
  RiKey2Line,
  RiQuestionMark,
  RiSparklingFill,
  RiTerminalFill,
  RiUserLine,
} from 'react-icons/ri';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/primitives/avatar';
import { EnvironmentBranchIcon } from '@/components/primitives/environment-branch-icon';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import TruncatedText from '@/components/truncated-text';
import { cn } from '@/utils/ui';
import {
  auditActorGoneLabelOf,
  auditResourceGoneLabelOf,
  auditResourceName,
  formatAuditActorDetail,
  formatAuditActorName,
  formatAuditResourceType,
} from './audit-log-format';
import { resourceIconFor } from './audit-log-icons';

/** The MCP logo, as the design draws it in an 8px badge. */
export function McpLogo({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 8 8"
      fill="none"
      stroke="currentColor"
      strokeWidth={0.65641}
      strokeLinecap="round"
      className={className}
      aria-hidden
    >
      <path
        transform="translate(0.702 0.612)"
        d="M0.328186 3.40125L3.11301 0.616433C3.49783 0.232022 4.12101 0.232022 4.50542 0.616433C4.89024 1.00084 4.89024 1.62443 4.50542 2.00884L2.40244 4.11223"
      />
      <path
        transform="translate(2.802 2.002)"
        d="M0.328186 2.69069L2.40203 0.616433C2.78685 0.232022 3.41003 0.232022 3.79485 0.616433L3.80921 0.631202C4.19362 1.01561 4.19362 1.63879 3.80921 2.02361L1.29024 4.54218C1.16224 4.67018 1.16224 4.87818 1.29024 5.00618L1.80757 5.52351"
      />
      <path
        transform="translate(1.832 1.602)"
        d="M2.67598 0.328125L0.616494 2.38802C0.232083 2.77243 0.232083 3.39561 0.616494 3.78043C1.0009 4.16484 1.62449 4.16484 2.0089 3.78043L4.06839 1.72054"
      />
    </svg>
  );
}

const SOURCE_BADGE_ICONS: Partial<Record<AuditSourceEnum, ComponentType<{ className?: string }>>> = {
  [AuditSourceEnum.CLI]: RiTerminalFill,
  [AuditSourceEnum.MCP]: McpLogo,
  [AuditSourceEnum.COPILOT]: RiSparklingFill,
  [AuditSourceEnum.API]: RiCodeSSlashLine,
};

export function ResourceIcon({ type, className }: { type: string; className?: string }) {
  const Icon = resourceIconFor(type);

  return (
    <span
      className={cn(
        'border-stroke-soft bg-bg-white flex size-5 shrink-0 items-center justify-center rounded-md border',
        className
      )}
    >
      <Icon className="text-icon-strong size-3" />
    </span>
  );
}

function initialsOf(name: string): string {
  const parts = name.split(/[\s@.]+/).filter(Boolean);

  return (parts[0]?.[0] ?? '?').concat(parts.length > 1 ? (parts[1]?.[0] ?? '') : '').toUpperCase();
}

type ActorAvatarSize = 'sm' | 'md' | 'lg';

/**
 * Sizes of an actor's picture: the list draws it at 24px with the source badge over its corner, the drawer at 32px,
 * and the actor card at 36px, or 32px with the badge in the card's 36px corner.
 */
const ACTOR_AVATAR_SIZES: Record<
  ActorAvatarSize,
  { box: string; picture: string; pictureWithBadge: string; symbol: string; initials: string; badge: string }
> = {
  sm: {
    box: 'size-6',
    picture: 'size-6',
    pictureWithBadge: 'size-6',
    symbol: 'size-2.5',
    initials: 'text-[10px]',
    badge: 'left-[13px] top-[13px]',
  },
  md: {
    box: 'size-8',
    picture: 'size-8',
    pictureWithBadge: 'size-8',
    symbol: 'size-4',
    initials: 'text-[11px]',
    badge: 'left-5 top-5',
  },
  lg: {
    box: 'size-9',
    picture: 'size-9',
    pictureWithBadge: 'size-8',
    symbol: 'size-4',
    initials: 'text-xs',
    badge: 'left-5 top-5',
  },
};

const ACTOR_SYMBOLS: Partial<Record<AuditActorTypeEnum, IconType>> = {
  [AuditActorTypeEnum.SECRET_KEY]: RiKey2Line,
  [AuditActorTypeEnum.UNKNOWN]: RiQuestionMark,
  [AuditActorTypeEnum.NOVU_SUPPORT]: RiCustomerService2Line,
};

/**
 * A name as the log shows it. When what it names is gone, the name is struck through and says why on hover or keyboard
 * focus: "Deleted", or "Former member" for a person who left the organization. It is an `<s>`, the element for text
 * that is no longer accurate, and only then a tab stop, as only then it has something to say. Screen readers read the
 * reason after the name, from text only they get: a tooltip that isn't open gives them nothing.
 */
export function AuditName({ name, goneLabel, className }: { name: string; goneLabel?: string; className?: string }) {
  if (!goneLabel) {
    return <span className={className}>{name}</span>;
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <s
          // biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so the tooltip saying why opens from the keyboard
          tabIndex={0}
          className={cn('line-through', className)}
        >
          {name}
          <span className="sr-only">{` (${goneLabel})`}</span>
        </s>
      </TooltipTrigger>
      <TooltipContent>{goneLabel}</TooltipContent>
    </Tooltip>
  );
}

/**
 * An actor's picture: a person's photo from when they acted (initials without one), a symbol for a key, Unknown or
 * Novu support, and a service's initial. A badge names the source when it wasn't the dashboard. A person who has left
 * the organization is a gray figure in place of their photo.
 */
export function ActorAvatar({
  event,
  size = 'sm',
}: {
  event: Pick<IAuditEvent, 'actor' | 'source'>;
  size?: ActorAvatarSize;
}) {
  const { actor, source } = event;
  const BadgeIcon = actor.type === AuditActorTypeEnum.SERVICE ? undefined : SOURCE_BADGE_ICONS[source];
  const sizes = ACTOR_AVATAR_SIZES[size];
  const picture = BadgeIcon ? sizes.pictureWithBadge : sizes.picture;
  const SymbolIcon = actor.isFormerMember ? RiUserLine : ACTOR_SYMBOLS[actor.type];

  return (
    <span className={cn('relative flex shrink-0', sizes.box)}>
      {actor.type === AuditActorTypeEnum.SERVICE ? (
        <span
          className={cn(
            'bg-feature text-static-white flex items-center justify-center rounded-md font-medium',
            picture,
            sizes.initials
          )}
        >
          {initialsOf(formatAuditActorName(actor)).slice(0, 1)}
        </span>
      ) : SymbolIcon ? (
        <span
          className={cn(
            'border-stroke-weak bg-bg-weak text-icon-sub flex items-center justify-center rounded-full border',
            picture
          )}
        >
          <SymbolIcon className={sizes.symbol} />
        </span>
      ) : (
        <Avatar className={picture}>
          {actor.imageUrl && <AvatarImage src={actor.imageUrl} alt="" className="object-cover" />}
          <AvatarFallback className={cn('bg-primary-alpha-10 text-primary-base font-medium', sizes.initials)}>
            {initialsOf(formatAuditActorName(actor))}
          </AvatarFallback>
        </Avatar>
      )}
      {BadgeIcon && (
        <span
          className={cn(
            'border-stroke-weak bg-bg-white text-text-strong absolute flex size-3.5 items-center justify-center rounded-full border-[0.5px]',
            sizes.badge
          )}
        >
          <BadgeIcon className="size-2" />
        </span>
      )}
    </span>
  );
}

export function ActorCell({ event }: { event: Pick<IAuditEvent, 'actor' | 'source'> }) {
  const detail = formatAuditActorDetail(event);

  return (
    <div className="flex min-w-0 items-center gap-2">
      <ActorAvatar event={event} />
      <div className="flex min-w-0 flex-col">
        <AuditName
          name={formatAuditActorName(event.actor)}
          goneLabel={auditActorGoneLabelOf(event.actor)}
          className="text-label-xs text-text-strong max-w-[150px] truncate"
        />
        {detail && <span className="text-text-soft max-w-[150px] truncate text-[11px] leading-[14px]">{detail}</span>}
      </div>
    </div>
  );
}

export function EventChip({ action, className }: { action: string; className?: string }) {
  return (
    <span
      className={cn(
        'bg-bg-weak text-text-sub font-code text-label-xs inline-block max-w-[226px] truncate rounded px-1.5 py-0.5 tracking-[-0.24px]',
        className
      )}
    >
      {action}
    </span>
  );
}

/**
 * A resource's icon, name and type. The name gives way first: its track can shrink to nothing, so a table too wide for
 * its box takes the room it lacks from this column alone, down to 196 px, and only then scrolls. The type, the longest
 * of which is "Webhook endpoint", always shows in full.
 */
export function ResourceCell({ resource }: { resource: IAuditEvent['resource'] }) {
  return (
    <div className="grid min-w-[196px] grid-cols-[auto_minmax(0,max-content)_auto] items-center justify-start gap-2">
      <ResourceIcon type={resource.type} />
      <AuditName
        name={auditResourceName(resource)}
        goneLabel={auditResourceGoneLabelOf(resource)}
        className="text-label-xs text-text-strong min-w-0 truncate"
      />
      <span className="text-paragraph-xs text-text-soft whitespace-nowrap">
        {formatAuditResourceType(resource.type)}
      </span>
    </div>
  );
}

/**
 * The mark of organization-wide events, which happened in no environment, in the frame of an environment's icon: `sm`
 * as the list draws it, `xs` as the drawer does.
 */
export function OrganizationIcon({ size = 'sm' }: { size?: 'xs' | 'sm' }) {
  return (
    <span
      className={cn(
        'text-icon-sub flex shrink-0 items-center justify-center rounded-[6px]',
        size === 'sm' ? 'border-stroke-soft bg-bg-weak size-5 border p-1' : 'size-4'
      )}
    >
      <RiBuildingLine className="size-3" />
    </span>
  );
}

/**
 * Like the Resource cell, the name gives way when the table is too wide for its box, down to "Development" in full; a
 * scope cut short, such as several environments, ends with "…" and shows in full on hover.
 */
const SCOPE_CELL = 'grid min-w-[104px] grid-cols-[auto_minmax(0,max-content)] items-center justify-start gap-2';

function ScopeName({ children }: { children: string }) {
  return <TruncatedText className="text-paragraph-xs text-text-sub font-normal">{children}</TruncatedText>;
}

/**
 * The environment an event happened in, colored like the environment switcher. An organization-wide event shows the
 * environments it touched, such as those whose value of a variable it changed, and Organization when it touched none,
 * as the Scope filter's Organization choice finds it.
 */
export function EnvironmentCell({
  environment,
  environments,
  touched = [],
}: {
  environment: IAuditEvent['environment'];
  environments?: IEnvironment[];
  touched?: Array<{ id: string; name: string }>;
}) {
  if (!environment) {
    if (touched.length === 0) {
      return (
        <div className={SCOPE_CELL}>
          <OrganizationIcon />
          <ScopeName>Organization</ScopeName>
        </div>
      );
    }

    const first = environments?.find((candidate) => candidate._id === touched[0].id);

    return (
      <div className={SCOPE_CELL}>
        <EnvironmentBranchIcon size="sm" environment={first ?? ({ name: touched[0].name } as IEnvironment)} />
        <ScopeName>{touched.map((item) => item.name).join(', ')}</ScopeName>
      </div>
    );
  }

  const current = environments?.find((candidate) => candidate._id === environment.id);
  const name = environment.name ?? current?.name ?? environment.id;

  return (
    <div className={SCOPE_CELL}>
      <EnvironmentBranchIcon size="sm" environment={current ?? ({ name } as IEnvironment)} />
      <ScopeName>{name}</ScopeName>
    </div>
  );
}
