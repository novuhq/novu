import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { FeatureFlagsService, PinoLogger, SubscriberTokensRequirement } from '@novu/application-generic';
import {
  CommunityOrganizationRepository,
  EnvironmentRepository,
  IApiKey,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { ChannelTypeEnum } from '@novu/stateless';

import { ApiKeyRevocationService } from '../../../auth/api-key-revocation/api-key-revocation.service';
import { isHmacValidForAnyKey } from '../../../shared/helpers/is-valid-hmac';
import { subscriberTokenRequiredForSession } from '../../../shared/utils/subscriber-token-required.error';
import { ChatOauthCommand } from './chat-oauth.command';
import {
  assertLegacyChatOauthIntegrationHmacEnabled,
  CHAT_INTEGRATION_NOT_FOUND_MESSAGE,
  isLegacySubscriberChatOauthHmacRequired,
  LEGACY_CHAT_OAUTH_MIGRATION_HINT,
  LEGACY_CHAT_OAUTH_NO_SIGNING_KEY_MESSAGE,
  resolveLegacyChatOauthHmacRequired,
  resolveLegacyChatOauthOrganization,
} from './legacy-chat-oauth.config';
import { encodeLegacyChatOauthState } from './legacy-chat-oauth-state';

/**
 * @deprecated See {@link LEGACY_CHAT_OAUTH_MIGRATION_HINT}.
 * @see apps/api/src/app/integrations/usecases/generate-chat-oath-url
 */
@Injectable()
export class ChatOauth {
  readonly SLACK_OAUTH_URL = 'https://slack.com/oauth/v2/authorize?';

  constructor(
    private integrationRepository: IntegrationRepository,
    private environmentRepository: EnvironmentRepository,
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagsService: FeatureFlagsService,
    private logger: PinoLogger,
    private apiKeyRevocationService: ApiKeyRevocationService,
    private subscriberTokensRequirement: SubscriberTokensRequirement
  ) {
    this.logger.setContext(ChatOauth.name);
  }

  async execute(command: ChatOauthCommand): Promise<string> {
    const organization = await resolveLegacyChatOauthOrganization(
      this.environmentRepository,
      this.organizationRepository,
      command.environmentId
    );
    if (
      await this.subscriberTokensRequirement.isRequired({
        organizationId: organization._id,
        environmentId: command.environmentId,
      })
    ) {
      throw subscriberTokenRequiredForSession();
    }

    const hmacRequiredEnabled = await isLegacySubscriberChatOauthHmacRequired(this.featureFlagsService, organization);

    const integration = await this.getIntegration(command);
    const { clientId, hmac } = integration.credentials;
    const integrationHmacEnabled = hmac === true;

    if (!clientId) {
      throw new NotFoundException(CHAT_INTEGRATION_NOT_FOUND_MESSAGE);
    }

    assertLegacyChatOauthIntegrationHmacEnabled(hmacRequiredEnabled, integrationHmacEnabled);

    const signingKeys = await this.apiKeyRevocationService.getSigningKeys({
      organizationId: integration._organizationId,
      environmentId: command.environmentId,
      apiKeys: await this.getEnvironmentApiKeys(command.environmentId),
    });
    if (!signingKeys.length) {
      throw new BadRequestException(LEGACY_CHAT_OAUTH_NO_SIGNING_KEY_MESSAGE);
    }

    const isHmacRequired = resolveLegacyChatOauthHmacRequired(hmacRequiredEnabled, integrationHmacEnabled);

    assertLegacyChatOauthHmac({
      isHmacRequired,
      apiKeys: signingKeys,
      subscriberId: command.subscriberId,
      externalHmacHash: command.hmacHash,
    });

    this.logger.warn(
      {
        environmentId: command.environmentId,
        organizationId: integration._organizationId,
        providerId: command.providerId,
        integrationIdentifier: integration.identifier,
        hmacRequiredEnabled,
        hmacEnabled: integrationHmacEnabled,
      },
      `Deprecated per-subscriber chat OAuth URL requested. ${LEGACY_CHAT_OAUTH_MIGRATION_HINT}`
    );

    const state = encodeLegacyChatOauthState(
      {
        environmentId: command.environmentId,
        subscriberId: command.subscriberId,
        providerId: command.providerId,
        integrationIdentifier: command.integrationIdentifier,
        subscriberVerified: isHmacRequired,
        timestamp: Date.now(),
      },
      signingKeys[0]
    );

    return this.getOAuthUrl(
      command.subscriberId,
      command.environmentId,
      clientId,
      state,
      command.integrationIdentifier
    );
  }

  private getOAuthUrl(
    subscriberId: string,
    environmentId: string,
    clientId: string,
    state: string,
    integrationIdentifier?: string
  ): string {
    // The redirect URI is registered with the provider and rebuilt verbatim by
    // the callback for the token exchange — it must stay byte-identical.
    let redirectUri = `${
      process.env.API_ROOT_URL
    }/v1/subscribers/${subscriberId}/credentials/slack/oauth/callback?environmentId=${environmentId}`;

    if (integrationIdentifier) {
      redirectUri = `${redirectUri}&integrationIdentifier=${integrationIdentifier}`;
    }

    return (
      `${this.SLACK_OAUTH_URL}client_id=${clientId}&scope=incoming-webhook&user_scope=` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}`
    );
  }

  private async getIntegration(command: ChatOauthCommand): Promise<IntegrationEntity> {
    const query: Partial<IntegrationEntity> & { _environmentId: string } = {
      _environmentId: command.environmentId,
      channel: ChannelTypeEnum.CHAT,
      providerId: command.providerId,
    };

    if (command.integrationIdentifier) {
      query.identifier = command.integrationIdentifier;
    }

    const integration = await this.integrationRepository.findOne(query, undefined, {
      query: { sort: { createdAt: -1 } },
    });

    if (!integration?.credentials) {
      this.logger.warn(
        {
          environmentId: command.environmentId,
          providerId: command.providerId,
          integrationIdentifier: command.integrationIdentifier,
          reason: integration ? 'missing credentials' : 'no matching integration',
        },
        'Legacy chat OAuth URL request could not be resolved to an integration'
      );

      throw new NotFoundException(CHAT_INTEGRATION_NOT_FOUND_MESSAGE);
    }

    return integration;
  }

  private async getEnvironmentApiKeys(environmentId: string): Promise<IApiKey[]> {
    const apiKeys = await this.environmentRepository.getApiKeys(environmentId);

    if (!apiKeys.length) {
      throw new NotFoundException(CHAT_INTEGRATION_NOT_FOUND_MESSAGE);
    }

    return apiKeys;
  }
}

/**
 * Validates the subscriber HMAC the way every other subscriber-facing surface
 * does: against the decrypted secret key the customer holds, and against every
 * active key so a rolling rotation does not break in-flight authorizations.
 * This flow used to hash the at-rest ciphertext instead, which no client could
 * reproduce — enabling `hmac` on an integration made the flow unusable rather
 * than protected.
 */
export function assertLegacyChatOauthHmac({
  isHmacRequired,
  apiKeys,
  subscriberId,
  externalHmacHash,
}: {
  isHmacRequired: boolean;
  apiKeys: string[];
  subscriberId: string;
  externalHmacHash: string | undefined;
}) {
  if (!isHmacRequired) {
    return;
  }

  if (!externalHmacHash) {
    throw new BadRequestException(
      'Hmac is enabled on the integration, please provide a HMAC hash on the request params'
    );
  }

  if (!isHmacValidForAnyKey(apiKeys, subscriberId, externalHmacHash)) {
    throw new BadRequestException('Hmac is enabled on the integration, please provide a valid HMAC hash');
  }
}
