import {
  EnvironmentTypeEnum,
  FeatureFlagsKeysEnum,
  type IEnvironment,
  isSubscriberTokensRequired,
  PermissionsEnum,
} from '@novu/shared';
import { RiArrowRightSLine, RiExternalLinkLine } from 'react-icons/ri';
import { useMatch, useNavigate } from 'react-router-dom';
import { NoticeStrip, noticeActionClassName } from '@/components/notice-strip';
import { LinkButton, Icon as LinkButtonIcon } from '@/components/primitives/button-link';
import { useAuth } from '@/context/auth/hooks';
import { useEnvironment } from '@/context/environment/hooks';
import { useArePermissionsSettled } from '@/hooks/use-are-permissions-settled';
import { useDismissedFlag } from '@/hooks/use-dismissed-flag';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { useFetchSubscriberSessionStats } from '@/hooks/use-fetch-subscriber-session-stats';
import { useHasPermission } from '@/hooks/use-has-permission';
import { buildRoute, ROUTES } from '@/utils/routes';
import { DEFAULT_WINDOW_DAYS, describeBanner, readinessOf } from './subscriber-tokens-readiness';

const MIGRATION_GUIDE_URL = 'https://docs.novu.co/platform/subscriber-tokens/migrate-from-hmac';
const LAYOUT_STATS_STALE_TIME_MS = 5 * 60 * 1000;

function getDismissStorageKey(userId: string, environmentId: string): string {
  return `novu-subscriber-tokens-banner-dismissed:${userId}:${environmentId}`;
}

export function SubscriberTokensBanner() {
  const isOnApiKeysPage = useMatch(ROUTES.API_KEYS) !== null;
  const arePermissionsSettled = useArePermissionsSettled();
  const isSubscriberTokensEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_SUBSCRIBER_TOKENS_ENABLED);
  const has = useHasPermission();
  const { currentUser } = useAuth();
  const { currentEnvironment } = useEnvironment();
  const storageKey =
    currentUser?._id && currentEnvironment?._id ? getDismissStorageKey(currentUser._id, currentEnvironment._id) : null;
  const [isDismissed, dismiss] = useDismissedFlag(storageKey);

  if (
    !currentEnvironment?.slug ||
    isOnApiKeysPage ||
    !arePermissionsSettled ||
    !isSubscriberTokensEnabled ||
    !has({ permission: PermissionsEnum.ENVIRONMENT_WRITE }) ||
    currentEnvironment.type !== EnvironmentTypeEnum.PROD ||
    isSubscriberTokensRequired(currentEnvironment) ||
    isDismissed
  ) {
    return null;
  }

  return (
    <ProductionOnHashesBanner
      environment={currentEnvironment}
      environmentSlug={currentEnvironment.slug}
      canReadLoginCounts={has({ permission: PermissionsEnum.API_KEY_READ })}
      onDismiss={storageKey ? dismiss : undefined}
    />
  );
}

function ProductionOnHashesBanner({
  environment,
  environmentSlug,
  canReadLoginCounts,
  onDismiss,
}: {
  environment: IEnvironment;
  environmentSlug: string;
  canReadLoginCounts: boolean;
  onDismiss?: () => void;
}) {
  const navigate = useNavigate();
  const statsQuery = useFetchSubscriberSessionStats({
    environment,
    days: DEFAULT_WINDOW_DAYS,
    enabled: canReadLoginCounts,
    staleTime: LAYOUT_STATS_STALE_TIME_MS,
    showError: false,
  });
  const stats = statsQuery.isError ? undefined : statsQuery.data;
  const readiness = stats?.available ? readinessOf(stats, false) : undefined;

  return (
    <NoticeStrip
      tone="information"
      onDismiss={onDismiss}
      actions={[
        <LinkButton
          key="review-setting"
          variant="modifiable"
          size="sm"
          className={noticeActionClassName('information')}
          trailingIcon={RiArrowRightSLine}
          onClick={() => navigate(buildRoute(ROUTES.API_KEYS, { environmentSlug }))}
        >
          Review setting
        </LinkButton>,
        <LinkButton
          key="migration-guide"
          asChild
          variant="modifiable"
          size="sm"
          className={noticeActionClassName('information')}
        >
          <a href={MIGRATION_GUIDE_URL} target="_blank" rel="noopener noreferrer">
            Migration guide
            <LinkButtonIcon as={RiExternalLinkLine} />
          </a>
        </LinkButton>,
      ]}
    >
      {describeBanner(readiness, environment.name)}
    </NoticeStrip>
  );
}
