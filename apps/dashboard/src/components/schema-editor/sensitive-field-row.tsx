import { PermissionsEnum } from '@novu/shared';
import { RiArrowRightUpLine, RiEyeLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { Code, DataPrivacyInfo } from '@/components/settings/data-privacy-info';
import { DATA_PRIVACY_SETTINGS_ANCHOR } from '@/components/settings/data-privacy-settings-utils';
import { useHasPermission } from '@/hooks/use-has-permission';
import { type SensitivePropertyMatch, useSensitiveFieldMatch } from '@/hooks/use-sensitive-field-match';
import { ROUTES } from '@/utils/routes';
import { cn } from '@/utils/ui';

/** Why the property is sensitive: its own name matches, or it's inside a parent whose name does. */
function SensitiveMatchText({ match }: { match: SensitivePropertyMatch }) {
  if (match.isInsideMatch) {
    return (
      <>
        Sensitive in Production. Inside <Code>{match.key}</Code>, which matches <Code>{match.word}</Code>.
      </>
    );
  }

  return (
    <>
      Sensitive in Production. Matches <Code>{match.word}</Code>.
    </>
  );
}

/** The short form under the row's label: where the property matches, or that nothing does. */
function SensitiveMatchLine({ match }: { match: SensitivePropertyMatch | undefined }) {
  if (!match) {
    return 'No match';
  }

  if (match.isInsideMatch) {
    return (
      <>
        In Production, inside <Code>{match.key}</Code>, which matches <Code>{match.word}</Code>
      </>
    );
  }

  return (
    <>
      In Production, matches <Code>{match.word}</Code>
    </>
  );
}

/** The Data privacy settings, where Owners and Admins manage the list, in a new tab so the schema stays open. */
function SettingsLink() {
  return (
    <Link
      to={`${ROUTES.SETTINGS_ORGANIZATION}#${DATA_PRIVACY_SETTINGS_ANCHOR}`}
      target="_blank"
      rel="noopener noreferrer"
      className="text-label-xs text-text-strong flex shrink-0 items-center gap-0.5 hover:underline"
    >
      Settings
      <RiArrowRightUpLine className="size-3.5" />
    </Link>
  );
}

/**
 * Whether a payload schema property is sensitive, in its settings, read only: the list is shared by every workflow
 * and managed in Settings. Not shown while no setting uses the list.
 */
export function SensitiveFieldRow({ propertyPath }: { propertyPath: readonly string[] }) {
  const { isInUse, match } = useSensitiveFieldMatch(propertyPath);
  const has = useHasPermission();

  if (!isInUse) {
    return null;
  }

  const canManage = has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });

  return (
    <div className="flex flex-col gap-0.5 py-1">
      <div className="flex items-center gap-1">
        <span className="text-label-xs text-foreground-950">Sensitive field</span>
        <DataPrivacyInfo title="Sensitive field">
          <p>
            {match && <SensitiveMatchText match={match} />}
            {!match &&
              (canManage
                ? 'Not sensitive. No word in the list matches this name.'
                : 'Not sensitive. Only Owners and Admins can change the list.')}
          </p>
        </DataPrivacyInfo>
        {canManage && (
          <span className="ml-auto">
            <SettingsLink />
          </span>
        )}
      </div>
      <span className="text-paragraph-xs text-text-soft">
        <SensitiveMatchLine match={match} />
      </span>
    </div>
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
  const { match } = useSensitiveFieldMatch(propertyPath);
  const has = useHasPermission();

  if (!match) {
    return null;
  }

  return (
    <div className={cn('text-paragraph-xs text-text-soft flex items-center gap-1.5 pl-2', className)}>
      <RiEyeLine className="text-icon-soft size-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 truncate">
        <SensitiveMatchText match={match} />
      </span>
      {has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE }) && <SettingsLink />}
    </div>
  );
}
