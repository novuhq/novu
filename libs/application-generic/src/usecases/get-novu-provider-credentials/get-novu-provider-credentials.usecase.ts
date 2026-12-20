import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CommunityUserRepository, EnvironmentEntity, OrganizationEntity, UserEntity } from '@novu/dal';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  EmailProviderIdEnum,
  FeatureFlagsKeysEnum,
  ICredentials,
  SmsProviderIdEnum,
} from '@novu/shared';
import { FeatureFlagsService } from '../../services';
import { AnalyticsService } from '../../services/analytics.service';
import { CalculateLimitNovuIntegration } from '../calculate-limit-novu-integration';
import { GetNovuProviderCredentialsCommand } from './get-novu-provider-credentials.command';

@Injectable()
export class GetNovuProviderCredentials {
  constructor(
    private analyticsService: AnalyticsService,
    protected calculateLimitNovuIntegration: CalculateLimitNovuIntegration,
    private userRepository: CommunityUserRepository,
    private featureFlagService: FeatureFlagsService
  ) {}

  async execute(integration: GetNovuProviderCredentialsCommand): Promise<ICredentials> {
    if (isNovuProvider(integration.providerId)) {
      const isTestProviderLimitsEnabled = await this.featureFlagService.getFlag({
        user: { _id: integration.userId } as UserEntity,
        environment: { _id: integration.environmentId } as EnvironmentEntity,
        organization: { _id: integration.organizationId } as OrganizationEntity,
        key: FeatureFlagsKeysEnum.IS_TEST_PROVIDER_LIMITS_ENABLED,
        defaultValue: false,
      });

      if (integration.providerId === EmailProviderIdEnum.Novu) {
        await this.assertSharedProviderRecipient(integration, isTestProviderLimitsEnabled);
      }

      const limitCommand = {
        channelType: integration.channelType,
        environmentId: integration.environmentId,
        organizationId: integration.organizationId,
      };
      const limit =
        integration.reserveQuota === false
          ? await this.calculateLimitNovuIntegration.execute(limitCommand)
          : await this.calculateLimitNovuIntegration.reserve(limitCommand);

      if (!limit) {
        throw new ConflictException(
          `Limit for Novu's ${integration.channelType.toLowerCase()} provider does not exist.`
        );
      }

      const limitReached = 'reserved' in limit ? !limit.reserved : limit.count >= limit.limit;

      if (limitReached) {
        this.analyticsService.track('[Novu Integration] - Limit reached', integration.userId, {
          channelType: integration.channelType,
          environmentId: integration.environmentId,
          organizationId: integration.organizationId,
          providerId: integration.providerId,
          ...limit,
        });
        throw new ConflictException(`Limit for Novu's ${integration.channelType.toLowerCase()} provider was reached.`);
      }
    }

    if (integration.providerId === EmailProviderIdEnum.Novu) {
      return {
        apiKey: process.env.NOVU_EMAIL_INTEGRATION_API_KEY,
        from: 'no-reply@novu.co',
        senderName: 'Novu',
        ipPoolName: 'Demo',
      };
    }

    if (integration.providerId === SmsProviderIdEnum.Novu) {
      return {
        accountSid: process.env.NOVU_SMS_INTEGRATION_ACCOUNT_SID,
        token: process.env.NOVU_SMS_INTEGRATION_TOKEN,
        from: process.env.NOVU_SMS_INTEGRATION_SENDER,
      };
    }

    if (integration.providerId === ChatProviderIdEnum.Novu) {
      return {
        clientId: process.env.NOVU_SLACK_INTEGRATION_CLIENT_ID,
        secretKey: process.env.NOVU_SLACK_INTEGRATION_CLIENT_SECRET,
      };
    }

    throw new NotFoundException(
      `Credentials for Novu's ${integration.channelType.toLowerCase()} provider could not be found`
    );
  }

  /**
   * Returns the quota unit taken by {@link execute} when the send stopped before
   * reaching the provider.
   */
  async releaseQuota(params: {
    channelType: ChannelTypeEnum;
    providerId: string;
    environmentId: string;
    organizationId: string;
  }): Promise<void> {
    if (!isNovuProvider(params.providerId)) {
      return;
    }

    await this.calculateLimitNovuIntegration.release({
      channelType: params.channelType,
      environmentId: params.environmentId,
      organizationId: params.organizationId,
    });
  }

  private async assertSharedProviderRecipient(
    integration: GetNovuProviderCredentialsCommand,
    isTestProviderLimitsEnabled: boolean
  ) {
    if (!integration.recipientEmail || (!integration.requireRecipientMatch && !isTestProviderLimitsEnabled)) {
      return;
    }

    const user = await this.userRepository.findById(integration.userId);
    const emailsMatch = Boolean(user?.email) && user?.email === integration.recipientEmail;
    const rejectRecipient = integration.requireRecipientMatch
      ? !emailsMatch
      : Boolean(user?.email) && user?.email !== integration.recipientEmail;

    if (rejectRecipient) {
      throw new ForbiddenException(sharedProviderRecipientMismatch(integration.recipientEmail));
    }
  }
}

function isNovuProvider(providerId: string): boolean {
  return (
    providerId === EmailProviderIdEnum.Novu ||
    providerId === SmsProviderIdEnum.Novu ||
    providerId === ChatProviderIdEnum.Novu
  );
}

function sharedProviderRecipientMismatch(recipientEmail: string): string {
  return `Recipient email (${recipientEmail}) does not match the current logged-in user. Novu test provider can only be used to send emails to the current logged-in user. Connect your own email provider to send emails to other addresses.`;
}
