import { PermissionsEnum } from '@novu/shared';
import { RiArrowRightSLine } from 'react-icons/ri';
import { useNavigate } from 'react-router-dom';
import { NoticeStrip, noticeActionClassName } from '@/components/notice-strip';
import { LinkButton } from '@/components/primitives/button-link';
import { useEnvironment } from '@/context/environment/hooks';
import { useArePermissionsSettled } from '@/hooks/use-are-permissions-settled';
import { useFetchApiKeys } from '@/hooks/use-fetch-api-keys';
import { useHasPermission } from '@/hooks/use-has-permission';
import { buildRoute, ROUTES } from '@/utils/routes';

// The layout mounts this on every page, so the keys are not fetched again on each navigation.
const API_KEYS_STALE_TIME_MS = 60 * 1000;

/**
 * Org-wide, non-dismissible notice while the current environment still has a secret key that the API marks as
 * having to be replaced. Shown to members who can see the keys, since they are the ones who can rotate them.
 */
export function ApiKeyRotationBanner() {
  const navigate = useNavigate();
  const has = useHasPermission();
  const canReadApiKeys = has({ permission: PermissionsEnum.API_KEY_READ });
  const arePermissionsSettled = useArePermissionsSettled();
  const { currentEnvironment } = useEnvironment();
  const apiKeysQuery = useFetchApiKeys({
    enabled: canReadApiKeys && arePermissionsSettled,
    staleTime: API_KEYS_STALE_TIME_MS,
    showError: false,
  });
  const requiresRotation = apiKeysQuery.data?.data?.some((apiKey) => apiKey.requiresRotation) ?? false;
  const environmentSlug = currentEnvironment?.slug;

  if (!canReadApiKeys || !requiresRotation || !currentEnvironment || !environmentSlug) {
    return null;
  }

  return (
    <NoticeStrip
      tone="error"
      actions={[
        <LinkButton
          key="rotate-key"
          variant="modifiable"
          size="sm"
          className={noticeActionClassName('error')}
          trailingIcon={RiArrowRightSLine}
          onClick={() => navigate(buildRoute(ROUTES.API_KEYS, { environmentSlug }))}
        >
          Rotate key
        </LinkButton>,
      ]}
    >
      As a security precaution, the {currentEnvironment.name} secret key is being revoked. Generate a new key and update
      your applications now.
    </NoticeStrip>
  );
}
