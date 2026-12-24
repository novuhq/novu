import { ServiceUnavailableException } from '@nestjs/common';
import { FeatureFlagsService } from '@novu/application-generic';
import { FeatureFlagsKeysEnum, UserSessionData } from '@novu/shared';

/** Refuses a trigger while the organization's kill switch is on. */
export async function checkTriggerKillSwitch(
  featureFlagsService: FeatureFlagsService,
  user: Pick<UserSessionData, 'organizationId' | 'environmentId'>
): Promise<void> {
  const isKillSwitchEnabled = await featureFlagsService.getFlag({
    key: FeatureFlagsKeysEnum.IS_ORG_KILLSWITCH_FLAG_ENABLED,
    defaultValue: false,
    organization: { _id: user.organizationId },
    environment: { _id: user.environmentId },
    component: 'trigger',
  });

  if (isKillSwitchEnabled) {
    throw new ServiceUnavailableException('Service temporarily unavailable for this organization');
  }
}
