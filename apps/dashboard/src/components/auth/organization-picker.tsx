import { useOrganizationList, useUser } from '@clerk/react';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { RiAddCircleLine, RiArrowRightSLine, RiLoader4Line, RiPlayFill } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/primitives/avatar';
import { Button } from '@/components/primitives/button';
import { Input } from '@/components/primitives/input';
import { ScrollArea } from '@/components/primitives/scroll-area';
import { showErrorToast } from '@/components/primitives/sonner-helpers';
import { SUPPORT_EMAIL } from '@/config';
import {
  detectRegionFromOrganization,
  detectRegionFromURL,
  RegionSelector,
  useShouldShowRegionSelector,
} from '@/context/region';
import { useLaunchDarklyIdentified, useLaunchDarklyUserIdentified } from '@/hooks/use-feature-flag';
import { useIsAgentSetupOnboardingEnabled } from '@/hooks/use-is-agent-setup-onboarding-enabled';
import { useTelemetry } from '@/hooks/use-telemetry';
import { isAbsoluteUrl } from '@/utils/apps';
import { clearOnboardingProvisioning } from '@/utils/connect';
import {
  clearPendingOrganizationDomain,
  getOrganizationDomainFromEmail,
  getOrganizationNameFromEmail,
  isValidOrganizationDomain,
  normalizeOrganizationDomain,
  storePendingOrganizationDomain,
} from '@/utils/organization-domain';
import { TelemetryEvent } from '@/utils/telemetry';
import { cn } from '@/utils/ui';

const SLUG_MAX_LENGTH = 50;
const SLUG_RETRY_LIMIT = 3;
// Row ≈ 56px (size-8 avatar + py-3). Cap visible rows at 6, past that the list scrolls.
const ORG_LIST_VISIBLE_ROWS = 6;
// Fixed height — Radix ScrollArea's Viewport uses h-full, which needs a definite parent
// height to scroll. `max-h` alone leaves the Viewport auto-sized so content gets clipped
// without a scrollbar appearing. Applied only when scrolling is actually needed.
const ORG_LIST_SCROLL_HEIGHT = 'h-[336px]';
// Clerk defaults to 10 per page — we override because the picker needs the full list before it can
// decide whether to auto-switch to the create view. Bumping to 100 (well under Clerk's 500 cap)
// puts virtually every real-world user on a single round trip.
const MEMBERSHIPS_PAGE_SIZE = 100;

// A blocked or slow LaunchDarkly never holds sign-up on the spinner: past this, the flags as they stand are used.
const FLAG_CONTEXT_TIMEOUT_MS = 3000;

function useLaunchDarklyIdentifiedWithin(timeoutMs: number): boolean {
  // A user who opens the picker from the organization dropdown still has an active organization, so only the
  // organization identify runs for them; a user with none gets the user identify. Either one means the flags are theirs.
  const isUserIdentified = useLaunchDarklyUserIdentified();
  const isOrganizationIdentified = useLaunchDarklyIdentified();
  const isIdentified = isUserIdentified || isOrganizationIdentified;
  const [hasTimedOut, setHasTimedOut] = useState(false);

  useEffect(() => {
    if (isIdentified) return;

    const timeout = window.setTimeout(() => setHasTimedOut(true), timeoutMs);

    return () => window.clearTimeout(timeout);
  }, [isIdentified, timeoutMs]);

  return isIdentified || hasTimedOut;
}

type OrganizationMembershipLike = {
  id: string;
  organization: {
    id: string;
    name: string;
    slug?: string | null;
    imageUrl: string;
    publicMetadata: Record<string, unknown>;
  };
};

type OrganizationSuggestionLike = {
  id: string;
  status: 'pending' | 'accepted';
  publicOrganizationData: {
    id: string;
    name: string;
    slug: string | null;
    imageUrl: string;
  };
  accept: () => Promise<OrganizationSuggestionLike>;
};

type OrganizationPickerProps = {
  afterCreateOrganizationUrl: string;
  /**
   * Creates the first organization of a user who has none and no invitation, named from their email address,
   * without showing the form. The form shows only if that fails. A user with an organization still gets the list.
   */
  autoCreateFirstOrganization?: boolean;
  /**
   * Lists only the organizations of this dashboard's region, with a note that counts the hidden ones and a way to
   * show them. For a CLI sign-in in progress: it exists in this region only, and choosing an organization of
   * another region moves the browser to that region's dashboard, where the sign-in can't be approved.
   */
  restrictToCurrentRegion?: boolean;
  /** Called with the new organization's id once it is created by `autoCreateFirstOrganization` and active. */
  onOrganizationAutoCreated?: (externalOrganizationId: string) => void;
  afterSelectOrganizationUrl: string;
  // Invoked when the user cancels the create form with no orgs to fall back to.
  onSignOut: () => void | Promise<void>;
};

type View = 'picker' | 'create';

function getInitials(name: string): string {
  const trimmed = name.trim();

  if (!trimmed) return '?';

  return trimmed
    .split(/\s+/)
    .map((word) => word[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX_LENGTH);
}

// A name with no Latin letters or digits ("你好世界") slugifies to nothing, and the form that hides the slug field
// cannot ask for one, so it gets a generated slug.
function slugifyOrGenerate(input: string): string {
  return slugify(input) || `org-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * The name of an organization created without the form: the company name the email address suggests, or one from
 * the user's first name when the address is a personal mailbox.
 */
function getAutoCreatedOrganizationName(email: string | null | undefined, firstName: string | null | undefined) {
  const trimmedFirstName = firstName?.trim();

  return (
    getOrganizationNameFromEmail(email) || (trimmedFirstName ? `${trimmedFirstName}'s organization` : 'My organization')
  );
}

function isSlugTakenError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errors = (error as { errors?: Array<{ code?: string; meta?: { paramName?: string } }> }).errors;
  if (!Array.isArray(errors)) return false;

  return errors.some(
    (entry) =>
      entry?.meta?.paramName === 'slug' &&
      (entry.code === 'form_identifier_exists' || entry.code === 'form_param_value_invalid')
  );
}

// Retry with a numeric suffix on slug collision so common names don't need manual renames.
async function createWithSlugRetry<T>(
  create: (slug: string) => Promise<T>,
  slug: string
): Promise<{ created: T | null; error: unknown }> {
  let error: unknown = null;

  for (let attempt = 0; attempt < SLUG_RETRY_LIMIT; attempt += 1) {
    const candidateSlug = attempt === 0 ? slug : `${slug}-${Math.floor(Math.random() * 9000 + 1000)}`;

    try {
      return { created: await create(candidateSlug), error: null };
    } catch (caught) {
      error = caught;
      if (!isSlugTakenError(caught)) {
        break;
      }
    }
  }

  return { created: null, error };
}

function readClerkErrorMessage(error: unknown, fallback: string): string {
  if (!error || typeof error !== 'object') return fallback;
  const errors = (error as { errors?: Array<{ message?: string; longMessage?: string }> }).errors;

  if (Array.isArray(errors) && errors.length > 0) {
    const first = errors[0];

    return first.longMessage || first.message || fallback;
  }

  if (error instanceof Error && error.message) {
    return error.message;
  }

  return fallback;
}

type OrganizationAvatarProps = {
  imageUrl?: string;
  name: string;
  className?: string;
};

function OrganizationAvatar({ imageUrl, name, className }: OrganizationAvatarProps) {
  return (
    <Avatar className={cn('size-8 rounded-full', className)}>
      {imageUrl ? <AvatarImage src={imageUrl} alt={name} /> : null}
      <AvatarFallback className="bg-linear-to-br from-primary-base via-primary-base to-error-base text-static-white text-xs font-medium">
        {getInitials(name)}
      </AvatarFallback>
    </Avatar>
  );
}

type OrganizationRowProps = {
  membership: OrganizationMembershipLike;
  onSelect: (organizationId: string) => void;
  isBusy: boolean;
  busyId: string | null;
};

function OrganizationRow({ membership, onSelect, isBusy, busyId }: OrganizationRowProps) {
  const isCurrentlySelecting = busyId === membership.organization.id;

  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
      onClick={() => onSelect(membership.organization.id)}
      disabled={isBusy}
      className={cn(
        'group flex w-full items-center gap-3 px-2.5 py-3 text-left transition-colors',
        'border-t border-stroke-soft first:border-t-0',
        'hover:bg-bg-weak disabled:cursor-default disabled:opacity-60'
      )}
    >
      <OrganizationAvatar imageUrl={membership.organization.imageUrl} name={membership.organization.name} />
      <span className="text-label-sm text-text-strong min-w-0 flex-1 truncate">{membership.organization.name}</span>
      {isCurrentlySelecting ? (
        <RiLoader4Line className="text-text-sub size-4 shrink-0 animate-spin" />
      ) : (
        <RiArrowRightSLine className="text-text-soft size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
      )}
    </motion.button>
  );
}

type OrganizationSuggestionRowProps = {
  suggestion: OrganizationSuggestionLike;
  onRequestJoin: (suggestion: OrganizationSuggestionLike) => void;
  isBusy: boolean;
  isRequesting: boolean;
  isAccepted: boolean;
};

function OrganizationSuggestionRow({
  suggestion,
  onRequestJoin,
  isBusy,
  isRequesting,
  isAccepted,
}: OrganizationSuggestionRowProps) {
  const organization = suggestion.publicOrganizationData;

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
      className="border-stroke-soft flex w-full items-center gap-3 border-t px-2.5 py-3 first:border-t-0"
    >
      <OrganizationAvatar imageUrl={organization.imageUrl} name={organization.name} />
      <div className="min-w-0 flex-1">
        <p className="text-label-sm text-text-strong truncate">{organization.name}</p>
        <p className="text-label-xs text-text-sub">Suggested for your verified email domain</p>
      </div>
      {isAccepted ? (
        <span className="text-label-xs text-text-sub shrink-0">Request sent</span>
      ) : (
        <Button
          type="button"
          variant="secondary"
          mode="outline"
          size="xs"
          onClick={() => onRequestJoin(suggestion)}
          disabled={isBusy}
        >
          {isRequesting ? (
            <>
              <RiLoader4Line className="size-3.5 animate-spin" />
              Requesting…
            </>
          ) : (
            'Request to join'
          )}
        </Button>
      )}
    </motion.div>
  );
}

type OrganizationListViewProps = {
  memberships: OrganizationMembershipLike[];
  suggestions: OrganizationSuggestionLike[];
  onSelect: (organizationId: string) => void;
  onRequestJoin: (suggestion: OrganizationSuggestionLike) => void;
  onCreateClick: () => void;
  onSignOut: () => void | Promise<void>;
  isBusy: boolean;
  busyId: string | null;
  requestingSuggestionId: string | null;
  acceptedSuggestionIds: Set<string>;
  // True while additional pages are streaming in from Clerk after page 1 has rendered.
  isLoadingMore: boolean;
};

function OrganizationListView({
  memberships,
  suggestions,
  onSelect,
  onRequestJoin,
  onCreateClick,
  onSignOut,
  isBusy,
  busyId,
  requestingSuggestionId,
  acceptedSuggestionIds,
  isLoadingMore,
}: OrganizationListViewProps) {
  const shouldScroll = memberships.length + suggestions.length > ORG_LIST_VISIBLE_ROWS || isLoadingMore;

  return (
    <div className={cn(CREATE_FORM_CLASS, FORM_FADE_IN)}>
      <SignedInHeader title="Choose an organization" />

      <div className="flex flex-col gap-3">
        <div className="border-stroke-soft bg-bg-white flex min-h-0 flex-col overflow-hidden rounded-lg border shadow-xs">
          <ScrollArea className={cn('w-full', shouldScroll && ORG_LIST_SCROLL_HEIGHT)}>
            <div className="flex flex-col">
              {suggestions.length > 0 ? (
                <div className="flex flex-col">
                  <p className="text-label-xs text-text-sub px-2.5 pt-2.5 pb-1">Suggested organizations</p>
                  <AnimatePresence initial={false} mode="popLayout">
                    {suggestions.map((suggestion) => (
                      <OrganizationSuggestionRow
                        key={suggestion.id}
                        suggestion={suggestion}
                        onRequestJoin={onRequestJoin}
                        isBusy={isBusy}
                        isRequesting={requestingSuggestionId === suggestion.id}
                        isAccepted={suggestion.status === 'accepted' || acceptedSuggestionIds.has(suggestion.id)}
                      />
                    ))}
                  </AnimatePresence>
                </div>
              ) : null}

              <AnimatePresence initial={false} mode="popLayout">
                {memberships.map((membership) => (
                  <OrganizationRow
                    key={membership.id}
                    membership={membership}
                    onSelect={onSelect}
                    isBusy={isBusy}
                    busyId={busyId}
                  />
                ))}
              </AnimatePresence>

              {isLoadingMore ? (
                <div
                  className="border-stroke-soft flex items-center justify-center gap-2 border-t py-3"
                  aria-live="polite"
                >
                  <RiLoader4Line className="text-text-sub size-4 animate-spin" />
                  <span className="text-label-xs text-text-sub">Loading more organizations…</span>
                </div>
              ) : null}
            </div>
          </ScrollArea>

          <button
            type="button"
            onClick={onCreateClick}
            disabled={isBusy}
            className={cn(
              'group flex w-full shrink-0 items-center gap-3 px-2.5 py-3 text-left transition-colors',
              'border-t border-stroke-soft',
              'hover:bg-bg-weak disabled:cursor-default disabled:opacity-60'
            )}
          >
            <span className="border-stroke-soft flex size-8 items-center justify-center rounded-full border border-dashed">
              <RiAddCircleLine className="text-text-sub size-4" />
            </span>
            <span className="text-label-sm text-text-sub flex-1">Create organization</span>
          </button>
        </div>
        <HelpAndExitLinks exitLabel="Sign out" onExit={() => void onSignOut()} disabled={isBusy} />
      </div>
    </div>
  );
}

// The list and its rows as they are without the agent setup onboarding flag.
function LegacyOrganizationRow({ membership, onSelect, isBusy, busyId }: OrganizationRowProps) {
  const isCurrentlySelecting = busyId === membership.organization.id;

  return (
    <motion.button
      type="button"
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
      onClick={() => onSelect(membership.organization.id)}
      disabled={isBusy}
      className={cn(
        'group flex w-full items-center gap-3 px-1 py-3 text-left transition-colors',
        'border-t border-stroke-soft first:border-t-0',
        'hover:bg-bg-weak/40 disabled:cursor-default disabled:opacity-60'
      )}
    >
      <OrganizationAvatar imageUrl={membership.organization.imageUrl} name={membership.organization.name} />
      <span className="text-label-sm text-text-strong min-w-0 flex-1 truncate font-medium">
        {membership.organization.name}
      </span>
      {isCurrentlySelecting ? (
        <RiLoader4Line className="text-text-sub size-4 shrink-0 animate-spin" />
      ) : (
        <RiArrowRightSLine className="text-text-soft size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
      )}
    </motion.button>
  );
}

function LegacyOrganizationSuggestionRow({
  suggestion,
  onRequestJoin,
  isBusy,
  isRequesting,
  isAccepted,
}: OrganizationSuggestionRowProps) {
  const organization = suggestion.publicOrganizationData;

  return (
    <motion.div
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -4 }}
      transition={{ duration: 0.15 }}
      className="border-stroke-soft flex w-full items-center gap-3 border-t px-1 py-3 first:border-t-0"
    >
      <OrganizationAvatar imageUrl={organization.imageUrl} name={organization.name} />
      <div className="min-w-0 flex-1">
        <p className="text-label-sm text-text-strong truncate font-medium">{organization.name}</p>
        <p className="text-label-xs text-text-sub">Suggested for your verified email domain</p>
      </div>
      {isAccepted ? (
        <span className="text-label-xs text-text-sub shrink-0">Request sent</span>
      ) : (
        <Button
          type="button"
          variant="secondary"
          mode="outline"
          size="xs"
          onClick={() => onRequestJoin(suggestion)}
          disabled={isBusy}
        >
          {isRequesting ? (
            <>
              <RiLoader4Line className="size-3.5 animate-spin" />
              Requesting…
            </>
          ) : (
            'Request to join'
          )}
        </Button>
      )}
    </motion.div>
  );
}

function LegacyOrganizationListView({
  memberships,
  suggestions,
  onSelect,
  onRequestJoin,
  onCreateClick,
  isBusy,
  busyId,
  requestingSuggestionId,
  acceptedSuggestionIds,
  isLoadingMore,
}: Omit<OrganizationListViewProps, 'onSignOut'>) {
  const productLabel = 'Novu Cloud';
  const shouldScroll = memberships.length + suggestions.length > ORG_LIST_VISIBLE_ROWS || isLoadingMore;

  return (
    <div className="flex w-full flex-col gap-6">
      <div className="flex flex-col items-center gap-1 text-center">
        <h1 className="text-label-md text-text-strong font-medium">Choose an organization</h1>
        <p className="text-label-sm text-text-sub">to continue to {productLabel}</p>
      </div>

      <div className="flex min-h-0 flex-col">
        <ScrollArea className={cn('w-full', shouldScroll && ORG_LIST_SCROLL_HEIGHT)}>
          {/* `pr-2` reserves room for the overlay scrollbar so the row chevron doesn't get clipped. */}
          <div className="flex flex-col pr-2">
            {suggestions.length > 0 ? (
              <div className="flex flex-col">
                <p className="text-label-xs text-text-sub px-1 pb-1 font-medium">Suggested organizations</p>
                <AnimatePresence initial={false} mode="popLayout">
                  {suggestions.map((suggestion) => (
                    <LegacyOrganizationSuggestionRow
                      key={suggestion.id}
                      suggestion={suggestion}
                      onRequestJoin={onRequestJoin}
                      isBusy={isBusy}
                      isRequesting={requestingSuggestionId === suggestion.id}
                      isAccepted={suggestion.status === 'accepted' || acceptedSuggestionIds.has(suggestion.id)}
                    />
                  ))}
                </AnimatePresence>
              </div>
            ) : null}

            <AnimatePresence initial={false} mode="popLayout">
              {memberships.map((membership) => (
                <LegacyOrganizationRow
                  key={membership.id}
                  membership={membership}
                  onSelect={onSelect}
                  isBusy={isBusy}
                  busyId={busyId}
                />
              ))}
            </AnimatePresence>

            {isLoadingMore ? (
              <div
                className="border-stroke-soft flex items-center justify-center gap-2 border-t py-3"
                aria-live="polite"
              >
                <RiLoader4Line className="text-text-sub size-4 animate-spin" />
                <span className="text-label-xs text-text-sub">Loading more organizations…</span>
              </div>
            ) : null}
          </div>
        </ScrollArea>

        <button
          type="button"
          onClick={onCreateClick}
          disabled={isBusy}
          className={cn(
            'group flex w-full shrink-0 items-center gap-3 px-1 py-3 text-left transition-colors',
            'border-t border-stroke-soft',
            'hover:bg-bg-weak/40 disabled:cursor-default disabled:opacity-60'
          )}
        >
          <span className="border-stroke-soft flex size-8 items-center justify-center rounded-full border border-dashed">
            <RiAddCircleLine className="text-text-sub size-4" />
          </span>
          <span className="text-label-sm text-text-sub flex-1 font-medium">Create organization</span>
        </button>
      </div>
    </div>
  );
}

type CreateOrganizationViewProps = {
  defaultName?: string;
  hasExistingOrgs: boolean;
  onCancel: () => void;
  onSubmit: (input: { name: string; slug: string; domain?: string }) => Promise<void>;
  isSubmitting: boolean;
};

const CREATE_FORM_CLASS =
  "flex w-full max-w-[350px] flex-col gap-8 self-center [font-feature-settings:'cv09'_1,'ss11'_1,'calt'_0,'liga'_0]";
const CREATE_FIELD_INPUT_CLASS = 'text-paragraph-sm h-[34px] pl-0.5';
// The form fades in over the spinner it replaces.
const FORM_FADE_IN = 'animate-in fade-in-0 duration-300 ease-out motion-reduce:animate-none';

function SignedInHeader({ title }: { title: string }) {
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? '';

  return (
    <div className="flex flex-col gap-1">
      {email ? (
        <p className="text-label-xs text-text-sub">
          <span className="text-text-soft">Signed in as </span>
          {email}
        </p>
      ) : null}
      <h1 className="text-label-lg tracking-[-0.27px] text-[#232529]">{title}</h1>
    </div>
  );
}

type HelpAndExitLinksProps = {
  exitLabel: string;
  onExit: () => void;
  disabled: boolean;
};

function HelpAndExitLinks({ exitLabel, onExit, disabled }: HelpAndExitLinksProps) {
  return (
    <div className="text-label-xs flex items-center justify-center gap-2">
      <p className="text-text-sub">
        Need help?{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`} className="text-text-strong hover:underline">
          Contact support
        </a>
      </p>
      <span aria-hidden className="size-0.5 rounded-full bg-black/30" />
      <button
        type="button"
        onClick={onExit}
        disabled={disabled}
        className="text-text-strong hover:underline disabled:opacity-60"
      >
        {exitLabel}
      </button>
    </div>
  );
}

type CreateOrganizationActionsProps = {
  isSubmitting: boolean;
  cancelLabel: string;
  onCancel: () => void;
};

// The design's dark button: #0E121B with a 16% white sheen, a hairline border and white text.
export const DARK_BUTTON_CLASS =
  'text-static-white h-[34px] w-full gap-2 border border-white/[0.12] bg-linear-to-b [background-color:#0e121b] from-white/16 to-white/0 shadow-[0px_1px_2px_0px_#1b1c1d7a,0px_0px_0px_1px_#242628]';

function CreateOrganizationActions({ isSubmitting, cancelLabel, onCancel }: CreateOrganizationActionsProps) {
  return (
    <div className="flex flex-col gap-3">
      <Button
        type="submit"
        variant="secondary"
        mode="gradient"
        size="xs"
        className={DARK_BUTTON_CLASS}
        disabled={isSubmitting}
      >
        {isSubmitting ? (
          <>
            <RiLoader4Line className="size-4 animate-spin" />
            Creating…
          </>
        ) : (
          <>
            Create organization
            <RiPlayFill aria-hidden className="size-2.5 opacity-60" />
          </>
        )}
      </Button>
      <HelpAndExitLinks exitLabel={cancelLabel} onExit={onCancel} disabled={isSubmitting} />
    </div>
  );
}

// The name field starts as the company name the user's email suggests. The user can load after the first render, so
// it is prefilled until the field is touched.
function useOrganizationNameField() {
  const { user } = useUser();
  const suggestedName = getOrganizationNameFromEmail(user?.primaryEmailAddress?.emailAddress);
  const [name, setNameState] = useState(suggestedName);
  const [isManuallyEdited, setIsManuallyEdited] = useState(false);

  useEffect(() => {
    if (!isManuallyEdited) {
      setNameState(suggestedName);
    }
  }, [suggestedName, isManuallyEdited]);

  const setName = useCallback((value: string) => {
    setIsManuallyEdited(true);
    setNameState(value);
  }, []);

  return [name, setName] as const;
}

// The create form as it is without the agent setup onboarding flag.
function CreateOrganizationView({
  defaultName = '',
  hasExistingOrgs,
  onCancel,
  onSubmit,
  isSubmitting,
}: CreateOrganizationViewProps) {
  const [name, setName] = useState(defaultName);
  const [slug, setSlug] = useState(() => slugify(defaultName));
  const [slugManuallyEdited, setSlugManuallyEdited] = useState(false);
  const shouldShowRegionSelector = useShouldShowRegionSelector();
  const nameId = useId();
  const slugId = useId();

  useEffect(() => {
    if (!slugManuallyEdited) {
      setSlug(slugify(name));
    }
  }, [name, slugManuallyEdited]);

  const trimmedName = name.trim();
  const trimmedSlug = slug.trim();
  const productLabel = 'Novu Cloud';
  const canSubmit = trimmedName.length > 0 && trimmedSlug.length > 0 && !isSubmitting;

  const cancelLabel = hasExistingOrgs ? 'Cancel' : 'Sign out';

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;

    await onSubmit({
      name: trimmedName,
      slug: trimmedSlug,
    });
  };

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h1 className="text-label-md text-text-strong font-medium">Create Organization</h1>
        <p className="text-label-sm text-text-sub">Set up your {productLabel} workspace.</p>
      </div>

      {shouldShowRegionSelector ? (
        <div className="flex items-center gap-2">
          <span className="text-label-xs text-text-strong font-medium">Region:</span>
          <RegionSelector />
        </div>
      ) : null}

      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-label-xs text-text-strong font-medium">
          Name
        </label>
        <Input
          id={nameId}
          name="name"
          placeholder="Organization name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          disabled={isSubmitting}
          autoFocus
          required
          maxLength={100}
        />
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor={slugId} className="text-label-xs text-text-strong font-medium">
          URL friendly identifier
        </label>
        <Input
          id={slugId}
          name="slug"
          placeholder="my-org"
          value={slug}
          onChange={(event) => {
            setSlugManuallyEdited(true);
            setSlug(event.target.value.toLowerCase());
          }}
          disabled={isSubmitting}
          required
          maxLength={SLUG_MAX_LENGTH}
        />
      </div>

      <div className="mt-2 flex items-center justify-end gap-2">
        <Button type="button" variant="secondary" mode="ghost" size="sm" onClick={onCancel} disabled={isSubmitting}>
          {cancelLabel}
        </Button>
        <Button type="submit" variant="primary" mode="gradient" size="sm" disabled={!canSubmit}>
          {isSubmitting ? (
            <>
              <RiLoader4Line className="size-4 animate-spin" />
              Creating…
            </>
          ) : (
            'Create organization'
          )}
        </Button>
      </div>
    </form>
  );
}

// The create form of the agent setup onboarding: the domain replaces the slug field, which is derived from the name.
function CreateOrganizationWithDomainView({
  hasExistingOrgs,
  onCancel,
  onSubmit,
  isSubmitting,
}: CreateOrganizationViewProps) {
  const { user } = useUser();
  const email = user?.primaryEmailAddress?.emailAddress ?? '';
  const emailDomain = getOrganizationDomainFromEmail(email);
  const [name, setName] = useOrganizationNameField();
  const [domain, setDomain] = useState(emailDomain);
  const [domainManuallyEdited, setDomainManuallyEdited] = useState(false);
  const [showDomainError, setShowDomainError] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const domainId = useId();
  const domainErrorId = useId();

  // The user can load after the first render, so prefill until the field is touched.
  useEffect(() => {
    if (!domainManuallyEdited) {
      setDomain(emailDomain);
    }
  }, [emailDomain, domainManuallyEdited]);

  const trimmedName = name.trim();
  const normalizedDomain = normalizeOrganizationDomain(domain);
  const isDomainValid = normalizedDomain.length === 0 || isValidOrganizationDomain(normalizedDomain);
  const canSubmit = trimmedName.length > 0 && !isSubmitting;

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;

    // The button stays enabled, as on the design, so an empty name sends the user back to the field.
    if (!canSubmit) {
      nameInputRef.current?.focus();

      return;
    }

    if (!isDomainValid) {
      setShowDomainError(true);

      return;
    }

    // The API already defaults the domain to the email's, so only a different one needs saving.
    const editedDomain = normalizedDomain && normalizedDomain !== emailDomain ? normalizedDomain : undefined;

    await onSubmit({ name: trimmedName, slug: slugifyOrGenerate(trimmedName), domain: editedDomain });
  };

  return (
    <form onSubmit={handleSubmit} className={cn(CREATE_FORM_CLASS, FORM_FADE_IN)} noValidate>
      <SignedInHeader title="Create your organization" />

      <div className="flex flex-col gap-7">
        <div className="flex flex-col gap-1">
          <label htmlFor={nameId} className="text-label-xs text-text-sub">
            Organization name
          </label>
          <Input
            ref={nameInputRef}
            id={nameId}
            name="name"
            size="xs"
            className={CREATE_FIELD_INPUT_CLASS}
            placeholder="Acme"
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={isSubmitting}
            autoFocus
            required
            maxLength={100}
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={domainId} className="text-label-xs text-text-sub">
            Organization domain URL
          </label>
          <Input
            id={domainId}
            name="domain"
            size="xs"
            className={CREATE_FIELD_INPUT_CLASS}
            placeholder="acme.com"
            value={domain}
            onChange={(event) => {
              setDomainManuallyEdited(true);
              setShowDomainError(false);
              setDomain(event.target.value);
            }}
            disabled={isSubmitting}
            hasError={showDomainError}
            aria-invalid={showDomainError}
            aria-describedby={showDomainError ? domainErrorId : undefined}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={253}
          />
          {showDomainError ? (
            <p id={domainErrorId} className="text-label-xs text-error-base">
              Enter a domain like acme.com, or leave it empty.
            </p>
          ) : null}
        </div>

        <CreateOrganizationActions
          isSubmitting={isSubmitting}
          cancelLabel={hasExistingOrgs ? 'Cancel' : 'Sign out'}
          onCancel={onCancel}
        />
      </div>
    </form>
  );
}

// Replacement for Clerk's <OrganizationList/> with custom create/select UX.
export function OrganizationPicker({
  afterCreateOrganizationUrl,
  afterSelectOrganizationUrl,
  autoCreateFirstOrganization = false,
  restrictToCurrentRegion = false,
  onOrganizationAutoCreated,
  onSignOut,
}: OrganizationPickerProps) {
  const track = useTelemetry();
  const { user } = useUser();
  const navigate = useNavigate();
  const isAgentSetupOnboardingEnabled = useIsAgentSetupOnboardingEnabled();
  // The flag picks the create form, so wait until it is evaluated for this user rather than the anonymous context.
  const isFlagContextReady = useLaunchDarklyIdentifiedWithin(FLAG_CONTEXT_TIMEOUT_MS);

  const { isLoaded, userMemberships, userSuggestions, createOrganization, setActive } = useOrganizationList({
    userMemberships: { infinite: true, pageSize: MEMBERSHIPS_PAGE_SIZE },
    userSuggestions: {
      infinite: true,
      pageSize: MEMBERSHIPS_PAGE_SIZE,
      status: ['pending', 'accepted'],
    },
  });

  const [hasRevalidated, setHasRevalidated] = useState(false);
  const [hasRevalidationFailed, setHasRevalidationFailed] = useState(false);

  // Read through a ref so calling `revalidate()` (which flips Clerk's internal state and rotates
  // the resource reference) doesn't re-fire effects and cancel the in-flight refresh before
  // `setHasRevalidated(true)` runs.
  const userMembershipsRef = useRef(userMemberships);
  userMembershipsRef.current = userMemberships;
  const userSuggestionsRef = useRef(userSuggestions);
  userSuggestionsRef.current = userSuggestions;

  // Force a fresh fetch on mount so a user arriving after delete/leave doesn't see a tombstoned
  // org, and so a freshly-accepted invitation membership (e.g. from a Clerk-hosted accept page)
  // shows up immediately when the user is redirected back to Novu.
  useEffect(() => {
    if (!isLoaded || hasRevalidated) return;

    let cancelled = false;
    const refresh = async () => {
      try {
        const results = await Promise.allSettled([
          userMembershipsRef.current?.revalidate?.(),
          userSuggestionsRef.current?.revalidate?.(),
        ]);
        if (!cancelled && results.some((result) => result.status === 'rejected')) {
          setHasRevalidationFailed(true);
        }
      } catch {
        // Revalidation failures shouldn't strand the user — show whatever is cached.
      } finally {
        if (!cancelled) {
          setHasRevalidated(true);
        }
      }
    };

    void refresh();

    return () => {
      cancelled = true;
    };
  }, [isLoaded, hasRevalidated]);

  // Drain pagination so the picker renders against the full membership list.
  useEffect(() => {
    if (!isLoaded) return;

    if (userMemberships?.hasNextPage && !userMemberships.isFetching) {
      userMemberships.fetchNext?.();
    }

    if (userSuggestions?.hasNextPage && !userSuggestions.isFetching) {
      userSuggestions.fetchNext?.();
    }
  }, [
    isLoaded,
    userMemberships?.hasNextPage,
    userMemberships?.isFetching,
    userMemberships,
    userSuggestions?.hasNextPage,
    userSuggestions?.isFetching,
    userSuggestions,
  ]);

  // Two readiness signals:
  //   - `isFirstPageReady` — render the picker as soon as page 1 lands so users with many orgs
  //     don't wait on a full-screen spinner while later pages stream in.
  //   - `isFullListLoaded` — gate the "auto-switch to create view if empty" decision on the
  //     complete list (an org might sit on page 2).
  const isFirstPageReady = isLoaded && hasRevalidated;
  const isFullListLoaded =
    isFirstPageReady &&
    !userMemberships?.isFetching &&
    userMemberships?.hasNextPage !== true &&
    !userSuggestions?.isFetching &&
    userSuggestions?.hasNextPage !== true;

  const allMemberships = useMemo<OrganizationMembershipLike[]>(
    () => (userMemberships?.data ?? []) as OrganizationMembershipLike[],
    [userMemberships?.data]
  );
  const [isShowingOtherRegions, setIsShowingOtherRegions] = useState(false);
  const filteredMemberships = useMemo<OrganizationMembershipLike[]>(() => {
    if (!restrictToCurrentRegion || isShowingOtherRegions) return allMemberships;

    const currentRegion = detectRegionFromURL();

    return allMemberships.filter(
      (membership) => detectRegionFromOrganization(membership.organization) === currentRegion
    );
  }, [allMemberships, restrictToCurrentRegion, isShowingOtherRegions]);
  const hiddenOtherRegionCount = allMemberships.length - filteredMemberships.length;
  const filteredSuggestions = useMemo<OrganizationSuggestionLike[]>(
    () => (userSuggestions?.data ?? []).filter(Boolean) as OrganizationSuggestionLike[],
    [userSuggestions?.data]
  );

  const [view, setView] = useState<View>('picker');
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [requestingSuggestionId, setRequestingSuggestionId] = useState<string | null>(null);
  const [acceptedSuggestionIds, setAcceptedSuggestionIds] = useState<Set<string>>(() => new Set());
  const [isCreating, setIsCreating] = useState(false);
  const hasTrackedRef = useRef(false);
  const hasInitializedViewRef = useRef(false);
  const hasAutoCreateStartedRef = useRef(false);
  const [hasAutoCreateFailed, setHasAutoCreateFailed] = useState(false);

  // Initial routing decision once the full membership list is in. If there are zero workspaces
  // (post-delete, post-leave, or a fresh sign-up), drop into the create form.
  useEffect(() => {
    if (!isFullListLoaded || hasInitializedViewRef.current) return;

    hasInitializedViewRef.current = true;

    if (filteredMemberships.length === 0 && filteredSuggestions.length === 0) {
      setView('create');
    }
  }, [isFullListLoaded, filteredMemberships.length, filteredSuggestions.length]);

  const handleSelect = useCallback(
    async (organizationId: string) => {
      if (!setActive || isSelecting) return;

      setIsSelecting(true);
      setSelectingId(organizationId);

      try {
        await setActive({ organization: organizationId });
        window.location.assign(afterSelectOrganizationUrl);
      } catch (error) {
        const message = readClerkErrorMessage(error, 'Unable to switch organizations.');
        showErrorToast(message, 'Organization switch failed');
        setIsSelecting(false);
        setSelectingId(null);
      }
    },
    [setActive, afterSelectOrganizationUrl, isSelecting]
  );

  const handleCreate = useCallback(
    async (
      { name, slug, domain }: { name: string; slug: string; domain?: string },
      { autoCreated = false }: { autoCreated?: boolean } = {}
    ): Promise<boolean> => {
      if (!createOrganization || !setActive) return false;

      setIsCreating(true);
      clearOnboardingProvisioning();

      const { created: createdOrg, error: lastError } = await createWithSlugRetry(
        (candidateSlug) => createOrganization({ name, slug: candidateSlug }),
        slug
      );

      if (!createdOrg) {
        clearOnboardingProvisioning();
        const message = readClerkErrorMessage(lastError, 'Failed to create organization.');
        showErrorToast(message, 'Create organization failed');
        setIsCreating(false);

        return false;
      }

      try {
        await setActive({ organization: createdOrg.id });
      } catch (error) {
        clearOnboardingProvisioning();
        const message = readClerkErrorMessage(error, 'Failed to activate the new organization.');
        showErrorToast(message, 'Activation failed');
        setIsCreating(false);

        return false;
      }

      // Saved by `useSavePendingOrganizationDomain` once the organization is provisioned, wherever the user lands.
      if (domain) {
        storePendingOrganizationDomain(domain, createdOrg.id);
      } else {
        clearPendingOrganizationDomain();
      }

      track(TelemetryEvent.CREATE_ORGANIZATION_FORM_SUBMITTED, {
        location: 'web',
        organizationId: createdOrg.id,
        organizationName: createdOrg.name,
        autoCreated,
      });
      hasTrackedRef.current = true;

      if (autoCreated) {
        onOrganizationAutoCreated?.(createdOrg.id);
      }

      if (isAbsoluteUrl(afterCreateOrganizationUrl)) {
        window.location.assign(afterCreateOrganizationUrl);

        return true;
      }

      void navigate(afterCreateOrganizationUrl);

      return true;
    },
    [createOrganization, setActive, afterCreateOrganizationUrl, track, navigate, onOrganizationAutoCreated]
  );

  // Counted over every region: a user whose organizations are all in another region is not a new user.
  const hasNoOrganizations = allMemberships.length === 0 && filteredSuggestions.length === 0;
  // An empty list that could not be read is not a user without organizations: that user gets the form, never a
  // new organization made for them.
  const haveListsLoadedWithoutError =
    isFullListLoaded && !hasRevalidationFailed && !userMemberships?.isError && !userSuggestions?.isError;
  const shouldAutoCreate = autoCreateFirstOrganization && haveListsLoadedWithoutError && hasNoOrganizations && !!user;

  // Runs once: a failure shows the form, where the user creates the organization by hand.
  useEffect(() => {
    if (!shouldAutoCreate || !createOrganization || !setActive || hasAutoCreateStartedRef.current) return;

    hasAutoCreateStartedRef.current = true;
    const name = getAutoCreatedOrganizationName(user.primaryEmailAddress?.emailAddress, user.firstName);

    void handleCreate({ name, slug: slugifyOrGenerate(name) }, { autoCreated: true }).then((created) => {
      if (!created) {
        setHasAutoCreateFailed(true);
      }
    });
  }, [shouldAutoCreate, createOrganization, setActive, user, handleCreate]);

  const handleRequestJoin = useCallback(
    async (suggestion: OrganizationSuggestionLike) => {
      if (requestingSuggestionId) return;

      setRequestingSuggestionId(suggestion.id);

      try {
        await suggestion.accept();
        setAcceptedSuggestionIds((current) => new Set(current).add(suggestion.id));
        void userSuggestionsRef.current?.revalidate?.().catch(() => undefined);
      } catch (error) {
        const message = readClerkErrorMessage(error, 'Unable to request access to this organization.');
        showErrorToast(message, 'Join request failed');
      } finally {
        setRequestingSuggestionId(null);
      }
    },
    [requestingSuggestionId]
  );

  const handleCancel = useCallback(() => {
    if (filteredMemberships.length > 0 || filteredSuggestions.length > 0) {
      setView('picker');

      return;
    }

    void onSignOut();
  }, [filteredMemberships.length, filteredSuggestions.length, onSignOut]);

  // Show the full-screen spinner only while page 1 is in flight. Once page 1 lands we render the
  // picker and surface the inline "Loading more…" row for any subsequent pages. Exception: if
  // page 1 yields no orgs but more pages are still streaming, keep the spinner so we don't briefly
  // render an empty header.
  const isStreamingMorePages = isFirstPageReady && !isFullListLoaded;
  const shouldWaitForMorePages =
    isStreamingMorePages && filteredMemberships.length === 0 && filteredSuggestions.length === 0;

  const isAutoCreating = shouldAutoCreate && !hasAutoCreateFailed;

  if (!isFirstPageReady || shouldWaitForMorePages || !isFlagContextReady || isAutoCreating) {
    return (
      <div className="flex min-h-[280px] w-full items-center justify-center">
        <RiLoader4Line className="text-text-sub size-5 animate-spin" />
      </div>
    );
  }

  const otherRegionsNote =
    hiddenOtherRegionCount > 0 ? (
      <OtherRegionsNote
        count={hiddenOtherRegionCount}
        // Back to the list: with every organization hidden the create form is open, and the list is what they asked for.
        onShowAll={() => {
          setIsShowingOtherRegions(true);
          setView('picker');
        }}
      />
    ) : null;

  if (view === 'create') {
    const CreateView = isAgentSetupOnboardingEnabled ? CreateOrganizationWithDomainView : CreateOrganizationView;

    return (
      <>
        {otherRegionsNote}
        <CreateView
          hasExistingOrgs={filteredMemberships.length > 0 || filteredSuggestions.length > 0}
          onCancel={handleCancel}
          onSubmit={async (organization) => {
            await handleCreate(organization);
          }}
          isSubmitting={isCreating}
        />
      </>
    );
  }

  if (!isAgentSetupOnboardingEnabled) {
    return (
      <>
        {otherRegionsNote}
        <LegacyOrganizationListView
          memberships={filteredMemberships}
          suggestions={filteredSuggestions}
          onSelect={handleSelect}
          onRequestJoin={handleRequestJoin}
          onCreateClick={() => setView('create')}
          isBusy={isSelecting || isCreating || requestingSuggestionId !== null}
          busyId={selectingId}
          requestingSuggestionId={requestingSuggestionId}
          acceptedSuggestionIds={acceptedSuggestionIds}
          isLoadingMore={isStreamingMorePages}
        />
      </>
    );
  }

  return (
    <>
      {otherRegionsNote}
      <OrganizationListView
        memberships={filteredMemberships}
        suggestions={filteredSuggestions}
        onSelect={handleSelect}
        onRequestJoin={handleRequestJoin}
        onCreateClick={() => setView('create')}
        onSignOut={onSignOut}
        isBusy={isSelecting || isCreating || requestingSuggestionId !== null}
        busyId={selectingId}
        requestingSuggestionId={requestingSuggestionId}
        acceptedSuggestionIds={acceptedSuggestionIds}
        isLoadingMore={isStreamingMorePages}
      />
    </>
  );
}

type OtherRegionsNoteProps = {
  count: number;
  onShowAll: () => void;
};

/** Says that organizations of other regions are left out while a CLI sign-in waits, and why. */
function OtherRegionsNote({ count, onShowAll }: OtherRegionsNoteProps) {
  return (
    <div className="border-stroke-soft text-text-sub text-label-xs mb-4 flex w-full flex-col gap-1 rounded-lg border border-dashed p-3">
      <span>
        {count === 1
          ? '1 organization in another region is hidden.'
          : `${count} organizations in other regions are hidden.`}{' '}
        Your coding agent’s sign-in was started for this region. To connect one of them, run the setup command again
        with --region.
      </span>
      <button type="button" onClick={onShowAll} className="text-text-strong w-fit font-medium hover:underline">
        Show all organizations
      </button>
    </div>
  );
}
