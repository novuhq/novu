import { ForbiddenException } from '@nestjs/common';
import { FeatureFlagsService, isSubscriberTokensEnabled, SubscriberTokenErrorEnum } from '@novu/application-generic';

export async function assertSubscriberTokensEnabled(args: {
  featureFlagsService: FeatureFlagsService;
  environmentId: string;
  organizationId: string;
}): Promise<void> {
  const enabled = await isSubscriberTokensEnabled(args);

  if (!enabled) {
    throw new ForbiddenException({
      statusCode: 403,
      message: 'Signed subscriber tokens are not enabled for this organization.',
      error: SubscriberTokenErrorEnum.DISABLED,
    });
  }
}
