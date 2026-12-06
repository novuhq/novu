import { Injectable } from '@nestjs/common';
import { FeatureFlagsService } from '@novu/application-generic';
import { AGENT_PLATFORM_EVENTS_SUPPORTED_PLATFORMS, FeatureFlagsKeysEnum } from '@novu/shared';
import type { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';

export interface PlatformEventsEligibilityInput {
  platform: AgentPlatformEnum | string;
  isKeyless: boolean;
  isHumanRelay: boolean;
  isManaged: boolean;
}

/**
 * Why an agent integration cannot use platform events or the platform API proxy, or `null` when it can.
 * Only integrations on the customer's own app qualify: on Novu-owned apps a call would act as Novu's app.
 */
export function platformEventsIneligibleReason(input: PlatformEventsEligibilityInput): string | null {
  if (!AGENT_PLATFORM_EVENTS_SUPPORTED_PLATFORMS.has(input.platform as AgentPlatformEnum)) {
    return `Platform events are not supported on ${input.platform} yet.`;
  }

  if (input.isKeyless || input.isHumanRelay || input.isManaged) {
    return 'Platform events are available only for agents connected through your own app.';
  }

  return null;
}

@Injectable()
export class PlatformEventsAccess {
  constructor(private readonly featureFlagsService: FeatureFlagsService) {}

  isEnabled(organizationId: string, environmentId: string): Promise<boolean> {
    return this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_AGENT_PLATFORM_EVENTS_ENABLED,
      defaultValue: false,
      organization: { _id: organizationId },
      environment: { _id: environmentId },
    });
  }
}
