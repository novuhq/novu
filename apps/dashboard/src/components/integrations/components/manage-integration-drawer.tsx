import {
  CHANNELS_WITH_PRIMARY,
  ChannelTypeEnum,
  EnvironmentTypeEnum,
  type IEnvironment,
  type IIntegration,
  type IProviderConfig,
} from '@novu/shared';
import type { ReactNode } from 'react';
import {
  RiAddFill,
  RiArrowRightUpLine,
  RiArrowRightWideFill,
  RiBarChartBoxLine,
  RiDeleteBin2Line,
  RiFileCopyLine,
  RiFlashlightLine,
  RiInformationLine,
  RiMoreFill,
  RiStackLine,
  RiStarFill,
} from 'react-icons/ri';
import { Badge, BadgeIcon } from '@/components/primitives/badge';
import { Button } from '@/components/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/primitives/dropdown-menu';
import { EnvironmentBranchIcon } from '@/components/primitives/environment-branch-icon';
import { SheetHeader, SheetTitle } from '@/components/primitives/sheet';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/primitives/tooltip';
import { cn } from '@/utils/ui';
import type { DuplicateTarget } from './hooks/use-duplicate-integration';
import type { IntegrationVerification } from './hooks/use-integration-verification';
import { ProviderIcon } from './provider-icon';
import { StatusDot } from './status-dot';
import { CHANNEL_LABELS, channelNoun, getIntegrationTimestamp } from './utils/helpers';
import { CARD_SHADOW, MENU_CLASS, MENU_ITEM_CLASS, POPOVER_SHADOW } from './utils/store-styles';

/** The API returns the stored timestamps, but the shared type doesn't declare them. */
/** "Oct 3 2026 11:20:05 UTC" */
function formatUtc(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const month = date.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const time = date.toLocaleTimeString('en-GB', { hour12: false, timeZone: 'UTC' });

  return `${month} ${date.getUTCDate()} ${date.getUTCFullYear()} ${time} UTC`;
}

type DuplicateMenuProps = {
  targets: DuplicateTarget[];
  note: string;
  isDuplicating: boolean;
  onDuplicate: (environment: IEnvironment) => void;
};

/** The environments to copy into, live ones under their own heading, and what gets copied. */
function DuplicateTargetItems({ targets, note, isDuplicating, onDuplicate }: DuplicateMenuProps) {
  const development = targets.filter((target) => target.environment.type !== EnvironmentTypeEnum.PROD);
  const live = targets.filter((target) => target.environment.type === EnvironmentTypeEnum.PROD);

  const renderRow = ({ environment, existing }: DuplicateTarget) => (
    <DropdownMenuItem
      key={environment._id}
      disabled={!!existing || isDuplicating}
      onSelect={() => onDuplicate(environment)}
      className="group/env h-8 gap-2 rounded-lg px-2 py-1.5 focus:bg-[#f5f7fa] data-[disabled]:opacity-100"
    >
      <EnvironmentBranchIcon environment={environment} size="xs" />
      <span className="text-label-sm text-text-strong group-data-[disabled]/env:text-text-soft flex-1 truncate">
        {environment.name}
      </span>
      <span className="text-label-xs text-text-soft shrink-0">{existing ? 'Already set up' : 'Not set up'}</span>
    </DropdownMenuItem>
  );

  return (
    <>
      {development.map(renderRow)}
      {live.length > 0 && (
        <>
          <span className="text-text-soft px-2 pb-1 pt-1.5 text-[11px] font-medium uppercase leading-5 tracking-wide">
            Live environments
          </span>
          {live.map(renderRow)}
        </>
      )}
      <p className="text-label-xs text-text-soft px-2 pb-1 pt-1.5">{note}</p>
    </>
  );
}

const DUPLICATE_MENU_CLASS = cn('bg-bg-white flex w-64 flex-col gap-0.5 rounded-xl border-0 p-1.5', POPOVER_SHADOW);

/**
 * The environment header's 28px buttons: white, with the design's neutral ring and drop (Light/Buttons/neutral),
 * 13px label and 15px icon.
 */
const ENV_HEADER_BUTTON_CLASS = cn(
  'text-text-strong h-7 shrink-0 gap-1.5 rounded-md border-0 px-2 text-[13px] font-medium leading-[1.1] [&>svg]:size-[15px]',
  'shadow-[0_1px_2px_0_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.08)] hover:shadow-[0_1px_2px_0_rgba(0,0,0,0.12),0_0_0_1px_rgba(0,0,0,0.08)]'
);

/** "Duplicate to…" beside the environment's name: only the environments it isn't set up in yet. */
function DuplicateToMenu({ targets, ...props }: DuplicateMenuProps) {
  const copyable = targets.filter((target) => !target.existing);
  const button = (
    <Button
      type="button"
      variant="secondary"
      mode="outline"
      size="2xs"
      leadingIcon={RiFileCopyLine}
      disabled={copyable.length === 0 || props.isDuplicating}
      className={ENV_HEADER_BUTTON_CLASS}
    >
      {props.isDuplicating ? 'Duplicating…' : 'Duplicate to…'}
    </Button>
  );

  if (copyable.length === 0) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>
          <span>{button}</span>
        </TooltipTrigger>
        <TooltipContent>It's set up in every environment.</TooltipContent>
      </Tooltip>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={DUPLICATE_MENU_CLASS}>
        <DuplicateTargetItems targets={copyable} {...props} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The drawer's top bar: the integration's provider, name and channel. Its actions sit with the environment. */
export function ManageIntegrationHeader({
  integration,
  provider,
}: {
  integration: IIntegration;
  provider: IProviderConfig;
}) {
  return (
    <SheetHeader className="border-stroke-soft flex-row items-center gap-2 space-y-0 border-b py-3 pl-4 pr-12">
      <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#f4f4f5] bg-[linear-gradient(180deg,rgba(255,255,255,0.2)_0%,rgba(255,255,255,0)_100%)]">
        <ProviderIcon providerId={provider.id} providerDisplayName={provider.displayName} className="size-[18px]" />
      </span>
      <SheetTitle className="text-label-md text-text-strong truncate">{integration.name}</SheetTitle>
      <Badge variant="stroke" color="gray" size="sm" className="shrink-0">
        {CHANNEL_LABELS[provider.channel]}
      </Badge>
      <span className="bg-stroke-soft ml-auto h-4 w-px shrink-0" aria-hidden="true" />
    </SheetHeader>
  );
}

/**
 * The ⋯ menu beside the environment's name. Every action applies to the integration in this environment only, so
 * Delete names the environment.
 */
function EnvironmentActionsMenu({
  environment,
  canVerify,
  canDelete,
  onVerify,
  onCopyIdentifier,
  onViewActivity,
  onDelete,
}: EnvironmentActionsProps & { environment?: IEnvironment }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="secondary"
          mode="outline"
          size="2xs"
          leadingIcon={RiMoreFill}
          className={cn(ENV_HEADER_BUTTON_CLASS, 'w-7 px-0')}
          aria-label={`${environment?.name ?? 'Environment'} actions`}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className={cn(MENU_CLASS, 'min-w-[220px]')}>
        {canVerify && (
          <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={onVerify}>
            <RiFlashlightLine />
            Verify integration
          </DropdownMenuItem>
        )}
        <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={onCopyIdentifier}>
          <RiStackLine />
          Copy identifier
        </DropdownMenuItem>
        {onViewActivity && (
          <DropdownMenuItem className={MENU_ITEM_CLASS} onSelect={onViewActivity}>
            <RiBarChartBoxLine />
            View activity
          </DropdownMenuItem>
        )}
        {canDelete && (
          <>
            <DropdownMenuSeparator className="bg-stroke-soft -mx-1 my-[3.5px]" />
            <DropdownMenuItem
              className={cn(MENU_ITEM_CLASS, 'text-error-base focus:text-error-base')}
              onSelect={onDelete}
            >
              <RiDeleteBin2Line />
              <span className="truncate">{environment ? `Delete from ${environment.name}` : 'Delete'}</span>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type EnvironmentActionsProps = {
  canVerify: boolean;
  canDelete: boolean;
  onVerify: () => void;
  onCopyIdentifier: () => void;
  /** Hidden when the member can't read the activity feed. */
  onViewActivity?: () => void;
  onDelete: () => void;
};

/**
 * The open environment's name, a Primary badge when it's the channel's primary here, "Duplicate to…" for the
 * environments it can be copied into, and the ⋯ menu of actions on the integration in this environment (env title).
 */
export function EnvironmentTitle({
  environment,
  integration,
  duplicateTargets,
  duplicateNote,
  isDuplicating,
  onDuplicate,
  ...actions
}: EnvironmentActionsProps & {
  environment?: IEnvironment;
  integration: IIntegration;
  /** Empty where it can't be copied, which hides "Duplicate to…". */
  duplicateTargets: DuplicateTarget[];
  duplicateNote: string;
  isDuplicating: boolean;
  onDuplicate: (environment: IEnvironment) => void;
}) {
  const isPrimary =
    !!integration.primary && !!integration.channel && CHANNELS_WITH_PRIMARY.includes(integration.channel);

  return (
    <div className="flex items-center gap-2">
      <EnvironmentBranchIcon environment={environment} size="sm" />
      <h3 className="text-label-sm text-text-strong min-w-0 truncate">{environment?.name ?? 'Environment'}</h3>
      {isPrimary && (
        <Badge variant="lighter" color="orange" size="md" className="shrink-0 gap-0.5 pl-1 pr-2">
          <BadgeIcon as={RiStarFill} className="mx-0" />
          Primary
        </Badge>
      )}
      <span className="flex-1" aria-hidden="true" />
      {duplicateTargets.length > 0 && (
        <DuplicateToMenu
          targets={duplicateTargets}
          note={duplicateNote}
          isDuplicating={isDuplicating}
          onDuplicate={onDuplicate}
        />
      )}
      <EnvironmentActionsMenu environment={environment} {...actions} />
    </div>
  );
}

/** Why the last "Verify integration" didn't pass, and what to do next. */
export function VerificationBanner({ verification }: { verification: IntegrationVerification }) {
  if (verification.tone !== 'error' && verification.tone !== 'warning') return null;

  const nextStep =
    verification.tone === 'error'
      ? 'Update the credentials, save, and verify again.'
      : 'Nothing was changed. Verify again in a few minutes.';

  return (
    <div className="bg-bg-weak border-stroke-weak flex items-stretch gap-3 rounded-lg border px-3 py-2.5">
      <span
        className={cn('w-1 shrink-0 rounded-full', verification.tone === 'error' ? 'bg-error-base' : 'bg-warning-base')}
        aria-hidden="true"
      />
      <p className="text-label-xs text-text-strong">
        {verification.message ? `${verification.message} ` : ''}
        {nextStep}
      </p>
    </div>
  );
}

/** Link to the provider's setup guide, under the settings. */
export function ProviderGuideLink({ provider }: { provider: IProviderConfig }) {
  if (!provider.docReference) return null;

  return (
    <a
      href={provider.docReference}
      target="_blank"
      rel="noopener noreferrer"
      className="bg-bg-weak border-stroke-weak text-label-xs text-text-strong hover:bg-bg-white flex items-stretch gap-3 rounded-lg border px-3 py-2.5 transition-colors"
    >
      <span className="w-1 shrink-0 rounded-full bg-[#717784]" aria-hidden="true" />
      {/* Chat providers connect through an app installed in the workspace; the rest are set up with credentials. */}
      {provider.channel === ChannelTypeEnum.CHAT
        ? `How to reinstall the Novu app in ${provider.displayName}`
        : `How to set up ${provider.displayName}`}
    </a>
  );
}

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-label-xs text-text-sub shrink-0">{label}</span>
      <span className="min-w-0 truncate text-right">{children}</span>
    </div>
  );
}

/**
 * The dashed outline of an environment without the integration. CSS draws a 1px dashed border as 3px dots, so an SVG
 * draws the design's longer dashes instead, following the row's 8px corners.
 */
function DashedOutline() {
  return (
    <svg aria-hidden className="text-stroke-soft pointer-events-none absolute inset-0 size-full overflow-visible">
      {/* Full size with the stroke on the edge; overflow-visible keeps its outer half. */}
      <rect width="100%" height="100%" rx="8" fill="none" stroke="currentColor" strokeDasharray="6 4" />
    </svg>
  );
}

/** A small uppercase divider over a group of environments, with a hint on hover. */
function EnvironmentGroupLabel({ label, hint }: { label: string; hint: string }) {
  return (
    <div className="flex w-full items-center gap-1 py-1">
      <span className="bg-stroke-soft h-px w-3 shrink-0" />
      <span className="text-paragraph-2xs text-text-soft flex shrink-0 items-center gap-0.5 uppercase">
        {label}
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="flex">
              <RiInformationLine className="size-3.5" />
            </span>
          </TooltipTrigger>
          <TooltipContent>{hint}</TooltipContent>
        </Tooltip>
      </span>
      <span className="bg-stroke-soft h-px flex-1" />
    </div>
  );
}

/**
 * The left-hand panel: details of the integration, and every environment. Where the integration is set up, its row
 * opens it; elsewhere the row is dashed, and clicking it adds the integration there when that's allowed.
 */
export function IntegrationDetailsPanel({
  integration,
  provider,
  environments,
  currentEnvironmentId,
  matches,
  verificationById,
  isSwitchDisabled,
  onSelect,
  onAddToEnvironment,
  canAddToEnvironment,
}: {
  integration: IIntegration;
  provider: IProviderConfig;
  environments: IEnvironment[];
  currentEnvironmentId?: string;
  /** The integrations with this identifier, one per environment. */
  matches: IIntegration[];
  verificationById: Map<string, IntegrationVerification>;
  /** While a save or delete runs, the rows can't switch to another integration. */
  isSwitchDisabled?: boolean;
  onSelect: (integration: IIntegration) => void;
  /** Opens an empty form to set the integration up in an environment that doesn't have it. */
  onAddToEnvironment?: (environment: IEnvironment) => void;
  /** False where it can't be added: read-only members, Inbox and Novu's demo providers. */
  canAddToEnvironment?: boolean;
}) {
  const isLive = (environment: IEnvironment) => environment.type === EnvironmentTypeEnum.PROD;
  const isSetUp = (environment: IEnvironment) => matches.some((match) => match._environmentId === environment._id);
  // In each group, the environments that have the integration come first and the missing ones sit under them.
  const setUpFirst = (list: IEnvironment[]) => [...list.filter(isSetUp), ...list.filter((env) => !isSetUp(env))];
  const development = setUpFirst(environments.filter((environment) => !isLive(environment)));
  const live = setUpFirst(environments.filter(isLive));

  const currentBadge = (environment: IEnvironment) =>
    environment._id === currentEnvironmentId && (
      <span className="bg-feature-lighter text-feature-base text-label-xs shrink-0 rounded px-1.5 py-0.5 uppercase">
        Current
      </span>
    );

  // A dashed row: the integration isn't set up in this environment (env/list-item, Setup=Missing). The whole row opens
  // an empty form to add it there; copying the open one's setup is "Copy to…" beside the environment's name.
  const renderMissingRow = (environment: IEnvironment) => {
    const canAdd = canAddToEnvironment && !!onAddToEnvironment;
    const content = (
      <>
        <DashedOutline />
        <span className="flex shrink-0 opacity-50">
          <EnvironmentBranchIcon environment={environment} size="sm" />
        </span>
        <span className="text-label-sm text-text-strong truncate">{environment.name}</span>
        {currentBadge(environment)}
        <span className="flex-1" />
        {canAdd && (
          <span className="text-text-sub group-hover:text-text-strong flex shrink-0 items-center py-0.5 transition-colors">
            <RiAddFill className="size-4" />
            <span className="text-label-xs px-1">Add</span>
          </span>
        )}
      </>
    );
    const rowClassName = 'relative flex h-10 w-full items-center gap-1.5 rounded-lg px-3 py-2.5';

    if (!canAdd) {
      return (
        <div key={environment._id} className={rowClassName}>
          {content}
        </div>
      );
    }

    return (
      <button
        key={environment._id}
        type="button"
        disabled={isSwitchDisabled}
        aria-label={`Add ${integration.name} to ${environment.name}`}
        onClick={() => onAddToEnvironment(environment)}
        className={cn(
          rowClassName,
          'group hover:bg-bg-white/60 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60'
        )}
      >
        {content}
      </button>
    );
  };

  const renderEnvironment = (environment: IEnvironment) => {
    const item = matches.find((match) => match._environmentId === environment._id);

    return item ? renderRow(item, environment) : renderMissingRow(environment);
  };

  const renderRow = (item: IIntegration, environment: IEnvironment) => {
    const isSelected = item._id === integration._id;
    const verification = verificationById.get(item._id);
    const isPrimary = !!item.primary && !!item.channel && CHANNELS_WITH_PRIMARY.includes(item.channel);

    return (
      <button
        key={item._id}
        type="button"
        aria-current={isSelected ? 'true' : undefined}
        disabled={isSwitchDisabled && !isSelected}
        onClick={() => onSelect(item)}
        className={cn(
          'flex h-10 w-full items-center gap-1.5 rounded-lg px-3 py-2.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60',
          // The open one is a raised card; the others are outlined, like env/list-item.
          isSelected ? cn('bg-bg-white', CARD_SHADOW) : 'border-stroke-weak hover:bg-bg-white/60 border'
        )}
      >
        <EnvironmentBranchIcon environment={environment} size="sm" />
        <span className="text-label-sm text-text-strong truncate">{environment.name}</span>
        {currentBadge(environment)}
        <span className="flex-1" />
        {/* Primary is set per environment, so each row says whether it's the primary there. */}
        {isPrimary && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span
                role="img"
                aria-label={`Primary in ${environment.name}`}
                className="flex size-4 shrink-0 items-center justify-center"
              >
                <RiStarFill className="size-4 text-[#f6b51e]" />
              </span>
            </TooltipTrigger>
            <TooltipContent>
              Primary {channelNoun(item.channel)} integration in {environment.name}
            </TooltipContent>
          </Tooltip>
        )}
        {verification && <StatusDot tone={verification.tone} />}
        <span className="flex size-4 shrink-0 items-center justify-center p-0.5">
          <RiArrowRightWideFill className="text-text-soft size-full" />
        </span>
      </button>
    );
  };

  return (
    <aside className="bg-bg-weak border-stroke-soft hidden w-[350px] shrink-0 flex-col overflow-y-auto border-r md:flex">
      <div className="border-stroke-soft border-b px-[18px] py-3">
        <DetailRow label="Integration">
          {provider.docReference ? (
            <a
              href={provider.docReference}
              target="_blank"
              rel="noopener noreferrer"
              className="text-label-xs text-text-strong inline-flex items-center gap-1.5"
            >
              <ProviderIcon providerId={provider.id} providerDisplayName={provider.displayName} className="size-4" />
              {provider.displayName}
              <RiArrowRightUpLine className="text-text-soft size-3.5" />
            </a>
          ) : (
            <span className="text-label-xs text-text-strong">{provider.displayName}</span>
          )}
        </DetailRow>
        <DetailRow label="Channel">
          <span className="text-label-xs text-text-strong">{CHANNEL_LABELS[provider.channel]}</span>
        </DetailRow>
        <DetailRow label="Identifier">
          <span className="text-code-xs font-code text-text-soft">{integration.identifier}</span>
        </DetailRow>
        <DetailRow label="Created at">
          <span className="text-code-xs font-code text-text-soft">
            {formatUtc(getIntegrationTimestamp(integration, 'createdAt'))}
          </span>
        </DetailRow>
        <DetailRow label="Last updated at">
          <span className="text-code-xs font-code text-text-soft">
            {formatUtc(getIntegrationTimestamp(integration, 'updatedAt'))}
          </span>
        </DetailRow>
      </div>

      <span className="text-code-xs font-code text-text-sub px-4 pt-4 uppercase tracking-[-0.24px]">Environments</span>
      <div className="flex flex-col gap-2 p-4">
        {development.map(renderEnvironment)}
        {live.length > 0 && (
          <>
            <EnvironmentGroupLabel label="Live environments" hint="Environments your users get notifications from." />
            {live.map(renderEnvironment)}
          </>
        )}
      </div>
    </aside>
  );
}

/** Status on the left; Cancel and the save action on the right. */
export function ManageIntegrationFooter({
  verification,
  formId,
  isSaving,
  canSave,
  isReadOnly,
  onCancel,
}: {
  verification: IntegrationVerification;
  formId: string;
  isSaving: boolean;
  canSave: boolean;
  isReadOnly: boolean;
  onCancel: () => void;
}) {
  return (
    <div className="bg-bg-weak border-stroke-soft flex items-center gap-2 border-t px-5 py-3">
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <StatusDot tone={verification.tone} />
        <span className="text-label-xs text-text-sub truncate">{verification.label}</span>
      </span>
      <Button
        type="button"
        variant="secondary"
        mode="ghost"
        size="2xs"
        className="text-text-strong h-7 rounded-md px-2 text-[13px] leading-[1.1]"
        onClick={onCancel}
      >
        Cancel
      </Button>
      {!isReadOnly && (
        <Button
          type="submit"
          form={formId}
          variant="primary"
          mode="gradient"
          size="2xs"
          className="h-7 rounded-md px-2 text-[13px] leading-[1.1]"
          disabled={!canSave}
          isLoading={isSaving}
        >
          Save changes
        </Button>
      )}
    </div>
  );
}
