import { createSensitiveFieldMatcher, PermissionsEnum } from '@novu/shared';
import { useMemo } from 'react';
import { RiArrowRightUpLine } from 'react-icons/ri';
import { Link } from 'react-router-dom';
import { Code, DataPrivacyInfo } from '@/components/settings/data-privacy-info';
import { DATA_PRIVACY_SETTINGS_ANCHOR } from '@/components/settings/data-privacy-settings-utils';
import { useHasPermission } from '@/hooks/use-has-permission';
import { useSensitiveFields } from '@/hooks/use-sensitive-fields';
import { ROUTES } from '@/utils/routes';

/** Why the property matches the organization's sensitive fields or doesn't, and who manages the list. */
function getSensitiveFieldExplanation(fieldName: string, word: string | undefined, canManage: boolean): string {
  if (word) {
    return canManage
      ? `The name matches ${word} in Sensitive fields, which apply in Production only. The list is shared by every workflow, so it’s managed in Settings.`
      : `The name matches ${word} in Sensitive fields, which apply in Production only. Owners and Admins manage it in Settings.`;
  }

  return canManage
    ? `Nothing in Sensitive fields matches ${fieldName}. The list applies in Production only and is shared by every workflow, so it’s managed in Settings.`
    : `Nothing in Sensitive fields matches ${fieldName}. The list applies in Production only. Owners and Admins manage it in Settings.`;
}

/**
 * Whether a payload schema property's name matches the organization's sensitive fields, read only: the list is shared
 * by every workflow and managed in Settings. Not shown while no setting uses the list.
 */
export function SensitiveFieldRow({ fieldName }: { fieldName: string }) {
  const { words } = useSensitiveFields();
  const has = useHasPermission();
  const matcher = useMemo(() => createSensitiveFieldMatcher(words), [words]);

  if (words.length === 0) {
    return null;
  }

  const word = matcher.match(fieldName);
  const canManage = has({ permission: PermissionsEnum.ORG_SETTINGS_WRITE });

  return (
    <div className="flex flex-col gap-0.5 py-1">
      <div className="flex items-center gap-1">
        <span className="text-label-xs text-foreground-950">Sensitive field</span>
        <DataPrivacyInfo title="Sensitive field">
          <p>{getSensitiveFieldExplanation(fieldName, word, canManage)}</p>
        </DataPrivacyInfo>
        <Link
          to={`${ROUTES.SETTINGS_ORGANIZATION}#${DATA_PRIVACY_SETTINGS_ANCHOR}`}
          target="_blank"
          rel="noopener noreferrer"
          className="text-label-xs text-text-strong ml-auto flex items-center gap-0.5 hover:underline"
        >
          Settings
          <RiArrowRightUpLine className="size-3.5" />
        </Link>
      </div>
      <span className="text-paragraph-xs text-text-soft">
        {word ? (
          <>
            In Production, matches <Code>{word}</Code>
          </>
        ) : (
          'No match'
        )}
      </span>
    </div>
  );
}
