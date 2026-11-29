import { ApiServiceLevelEnum, FeatureNameEnum, type GetSubscriptionDto, getFeatureForTierAsNumber } from '@novu/shared';
import { IS_SELF_HOSTED } from '../config';

type OrganizationLike = { createdAt: Date };

type PlanContext = Partial<{
  subscription: GetSubscriptionDto | null;
  organization: OrganizationLike | null;
}>;

/** The URL keeps the period, not a timestamp, so a tab left open or a saved link always means "the last N days". */
const LOGS_DATE_RANGE_OPTIONS = [
  { value: '24h', label: 'Last 24 Hours', ms: 24 * 60 * 60 * 1000 },
  { value: '7d', label: '7 Days', ms: 7 * 24 * 60 * 60 * 1000 },
  { value: '30d', label: '30 Days', ms: 30 * 24 * 60 * 60 * 1000 },
  { value: '60d', label: '60 Days', ms: 60 * 24 * 60 * 60 * 1000 },
  { value: '90d', label: '90 Days', ms: 90 * 24 * 60 * 60 * 1000 },
];

const DEFAULT_LOGS_DATE_RANGE = LOGS_DATE_RANGE_OPTIONS[0];

function getLogsDateRangeOption(dateRange?: string | null) {
  return LOGS_DATE_RANGE_OPTIONS.find((option) => option.value === dateRange);
}

function getLogsRetentionMs({
  organization,
  apiServiceLevel,
}: {
  organization: OrganizationLike;
  apiServiceLevel?: ApiServiceLevelEnum;
}): number {
  const isLegacyFreeTier =
    apiServiceLevel === ApiServiceLevelEnum.FREE && organization && organization.createdAt < new Date('2025-02-28');

  // legacy free can go up to 30 days
  if (isLegacyFreeTier) {
    return 30 * 24 * 60 * 60 * 1000;
  }

  return getFeatureForTierAsNumber(
    FeatureNameEnum.PLATFORM_ACTIVITY_FEED_RETENTION,
    IS_SELF_HOSTED ? ApiServiceLevelEnum.UNLIMITED : apiServiceLevel || ApiServiceLevelEnum.FREE,
    true
  );
}

export function buildLogsDateFilters({
  organization,
  apiServiceLevel,
}: {
  organization: OrganizationLike;
  apiServiceLevel?: ApiServiceLevelEnum;
}) {
  const maxRetentionMs = getLogsRetentionMs({ organization, apiServiceLevel });

  return LOGS_DATE_RANGE_OPTIONS.map((option) => {
    return {
      disabled: option.ms > maxRetentionMs,
      label: option.label,
      value: option.value,
    };
  });
}

export function getMaxAvailableLogsDateRange({ subscription, organization }: PlanContext): string {
  if (!organization || !subscription) {
    return DEFAULT_LOGS_DATE_RANGE.value;
  }

  const lastAvailableLogsFilter = buildLogsDateFilters({
    organization,
    apiServiceLevel: subscription.apiServiceLevel,
  })
    .filter((option) => !option.disabled)
    .at(-1);

  return lastAvailableLogsFilter?.value ?? DEFAULT_LOGS_DATE_RANGE.value;
}

/**
 * Links from before the URL kept a period carry the start as `createdGte` (epoch milliseconds), and the MCP server
 * still builds them for an arbitrary `createdAfter`. The shortest period that reaches back that far shows everything
 * the link meant, and a bit more when the start is closer than the shortest period.
 */
function getLogsDateRangeOptionForCreatedGte(createdGte: string | null | undefined, now: Date) {
  const start = createdGte ? Number(createdGte) : Number.NaN;

  if (!Number.isFinite(start)) {
    return undefined;
  }

  const elapsedMs = now.getTime() - start;

  return LOGS_DATE_RANGE_OPTIONS.find((option) => option.ms >= elapsedMs) ?? LOGS_DATE_RANGE_OPTIONS.at(-1);
}

/**
 * The period the Logs page shows: the URL's when the plan allows it, otherwise the longest one the plan allows. A link
 * saved on a bigger plan, or before a downgrade, then never asks the API for more than the plan keeps.
 */
export function resolveLogsDateRange({
  dateRange,
  createdGte,
  subscription,
  organization,
  now = new Date(),
}: PlanContext & { dateRange?: string | null; createdGte?: string | null; now?: Date }) {
  const requested = getLogsDateRangeOption(dateRange) ?? getLogsDateRangeOptionForCreatedGte(createdGte, now);
  const maxAvailable = getMaxAvailableLogsDateRange({ subscription, organization });

  if (!requested) {
    return maxAvailable;
  }

  if (IS_SELF_HOSTED) {
    return requested.value;
  }

  if (!organization || !subscription) {
    return maxAvailable;
  }

  const retentionMs = getLogsRetentionMs({ organization, apiServiceLevel: subscription.apiServiceLevel });

  return requested.ms > retentionMs ? maxAvailable : requested.value;
}

/**
 * The API's createdGte for a period, worked out when the request goes out. A period as long as the plan's window is
 * left out: the API then searches its whole window on its own clock, so a browser clock running behind can't push the
 * start past the window and get a 402.
 */
export function getRequestLogsCreatedGte({
  dateRange,
  subscription,
  organization,
  now = new Date(),
}: PlanContext & { dateRange: string; now?: Date }): number | undefined {
  const periodMs = (getLogsDateRangeOption(dateRange) ?? DEFAULT_LOGS_DATE_RANGE).ms;

  if (
    !IS_SELF_HOSTED &&
    organization &&
    subscription &&
    periodMs >= getLogsRetentionMs({ organization, apiServiceLevel: subscription.apiServiceLevel })
  ) {
    return undefined;
  }

  return now.getTime() - periodMs;
}
