import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { RiArrowRightUpLine, RiEyeLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { HiddenMarkerIcon } from '@/components/icons/hidden-marker';
import { Tooltip, TooltipTrigger } from '@/components/primitives/tooltip';
import { Code, DataPrivacyInfo, DataPrivacyTooltipContent } from '@/components/settings/data-privacy-info';
import { DATA_PRIVACY_SETTINGS_ANCHOR } from '@/components/settings/data-privacy-settings-utils';
import { type SensitivePropertyMatch, useSensitiveFieldMatch } from '@/hooks/use-sensitive-field-match';
import { ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';

const MARK_TRANSITION = { duration: 0.15 } as const;
const NUDGE_TRANSITION = { duration: 0.2, ease: 'easeInOut' } as const;
const NO_TRANSITION = { duration: 0 } as const;

/** Why the property is sensitive: its own name matches, or it's inside a parent whose name does. */
function SensitiveMatchText({ match, codeClassName }: { match: SensitivePropertyMatch; codeClassName?: string }) {
  if (match.isInsideMatch) {
    return (
      <>
        Sensitive in Production. Inside <Code className={codeClassName}>{match.key}</Code>, which matches{' '}
        <Code className={codeClassName}>{match.word}</Code>.
      </>
    );
  }

  return (
    <>
      Sensitive in Production. Matches <Code className={codeClassName}>{match.word}</Code>.
    </>
  );
}

/** The short form under the row's label: where the property matches, or that nothing does. */
function SensitiveMatchLine({ match }: { match: SensitivePropertyMatch | undefined }) {
  if (!match) {
    return <span className="text-paragraph-xsmall text-fg-muted">No match</span>;
  }

  return (
    <span className="text-paragraph-xsmall text-fg-subtle truncate">
      {match.isInsideMatch ? (
        <>
          In Production, inside <Code className="text-fg-base">{match.key}</Code>, which matches{' '}
          <Code className="text-fg-base">{match.word}</Code>
        </>
      ) : (
        <>
          In Production, matches <Code className="text-fg-base">{match.word}</Code>
        </>
      )}
    </span>
  );
}

/** The Data privacy settings, where Owners and Admins manage the list, in a new tab so the schema stays open. */
function SettingsLink() {
  return (
    <Link
      to={`${ROUTES.SETTINGS_ORGANIZATION}#${DATA_PRIVACY_SETTINGS_ANCHOR}`}
      target="_blank"
      rel="noopener noreferrer"
      className="text-label-xsmall-plus text-fg-base flex shrink-0 items-center gap-0.5 hover:underline"
    >
      Settings
      <RiArrowRightUpLine className="size-3" />
    </Link>
  );
}

/**
 * Whether a payload schema property is sensitive, in its settings, read only: the list is shared by every workflow
 * and managed in Settings. Not shown while no setting uses the list.
 */
export function SensitiveFieldRow({ propertyPath }: { propertyPath: readonly string[] }) {
  const { isInUse, canManage, match } = useSensitiveFieldMatch(propertyPath);

  if (!isInUse) {
    return null;
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex h-5 items-center gap-0.5">
        <span className="text-label-xsmall-plus text-fg-subtle">Sensitive field</span>
        <DataPrivacyInfo
          title="Sensitive field"
          description={
            match ? (
              <SensitiveMatchText match={match} />
            ) : canManage ? (
              'Not sensitive. No word in the list matches this name.'
            ) : (
              'Not sensitive. Only Owners and Admins can change the list.'
            )
          }
        />
        {canManage && (
          <span className="ml-auto">
            <SettingsLink />
          </span>
        )}
      </div>
      <SensitiveMatchLine match={match} />
    </div>
  );
}

/** Inside a sensitive property's name field, at its right end; fades in and out as the name starts or stops matching. */
export function SensitiveFieldMarker({ propertyPath }: { propertyPath: readonly string[] }) {
  const { match } = useSensitiveFieldMatch(propertyPath);
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {match && (
        <motion.span
          key="sensitive-field-marker"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={shouldReduceMotion ? NO_TRANSITION : MARK_TRANSITION}
          className="mr-0.5 flex shrink-0"
        >
          <Tooltip>
            <TooltipTrigger asChild>
              <span role="img" aria-label="Sensitive field" className="flex">
                <HiddenMarkerIcon className="text-fg-muted size-3.5 opacity-50" aria-hidden />
              </span>
            </TooltipTrigger>
            <DataPrivacyTooltipContent side="top">
              <SensitiveMatchText match={match} />
            </DataPrivacyTooltipContent>
          </Tooltip>
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/** Under a sensitive property in the payload schema list, so it shows without opening the property's settings. */
export function SensitiveFieldNudge({
  propertyPath,
  className,
}: {
  propertyPath: readonly string[];
  className?: string;
}) {
  const { canManage, match } = useSensitiveFieldMatch(propertyPath);
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence initial={false}>
      {match && (
        <motion.div
          key="sensitive-field-nudge"
          initial={{ height: 0, opacity: 0 }}
          animate={{ height: 'auto', opacity: 1 }}
          exit={{ height: 0, opacity: 0 }}
          transition={shouldReduceMotion ? NO_TRANSITION : NUDGE_TRANSITION}
          className="overflow-hidden"
        >
          <div className={cn('text-paragraph-xsmall text-fg-subtle flex items-center gap-1.5 pl-2', className)}>
            <RiEyeLine className="text-fg-muted size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              <SensitiveMatchText match={match} codeClassName="text-fg-base" />
            </span>
            {canManage && <SettingsLink />}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
