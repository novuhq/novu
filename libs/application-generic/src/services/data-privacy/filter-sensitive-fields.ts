import { FeatureFlagsKeysEnum } from '@novu/shared';
import { getDataPrivacyState } from './data-privacy-state';

/**
 * The words Filter uses in an environment right now: the organization's sensitive fields while Filter is on and its
 * Data privacy settings apply there (`getDataPrivacyState`), or undefined, also for an empty list. The rollout flag is
 * read first, in memory, so organizations without it pay no environment or organization read on the trigger and
 * request-log paths.
 */
export async function getFilterSensitiveFields(
  dependencies: Parameters<typeof getDataPrivacyState>[0],
  context: Parameters<typeof getDataPrivacyState>[1]
): Promise<string[] | undefined> {
  if (process.env.NOVU_ENTERPRISE !== 'true') {
    return undefined;
  }

  const isEnabled = await dependencies.featureFlagsService.getFlag({
    key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
    defaultValue: false,
    organization: { _id: context.organizationId },
  });

  if (!isEnabled) {
    return undefined;
  }

  const state = await getDataPrivacyState(dependencies, context);
  if (!state.applies || !state.settings.filter.enabled || state.settings.sensitiveFields.length === 0) {
    return undefined;
  }

  return state.settings.sensitiveFields;
}
