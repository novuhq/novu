import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CreateOrUpdateSubscriberCommand,
  CreateOrUpdateSubscriberUseCase,
  decryptCredentials,
  FeatureFlagsService,
  PinoLogger,
  SubscriberTokensRequirement,
} from '@novu/application-generic';
import {
  ChannelTypeEnum,
  CommunityOrganizationRepository,
  EnvironmentEntity,
  EnvironmentRepository,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { ChatProviderIdEnum, ENDPOINT_TYPES, ICredentialsDto } from '@novu/shared';
import axios from 'axios';
import { ApiKeyRevocationService } from '../../../auth/api-key-revocation/api-key-revocation.service';
import { CreateChannelEndpointCommand } from '../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.command';
import { CreateChannelEndpoint } from '../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.usecase';
import { subscriberTokenRequiredForSession } from '../../../shared/utils/subscriber-token-required.error';
import { assertLegacyChatOauthHmac } from '../chat-oauth/chat-oauth.usecase';
import {
  assertLegacyChatOauthIntegrationHmacEnabled,
  CHAT_INTEGRATION_NOT_FOUND_MESSAGE,
  isLegacySubscriberChatOauthHmacRequired,
  LEGACY_CHAT_OAUTH_MIGRATION_HINT,
  resolveLegacyChatOauthHmacRequired,
  resolveLegacyChatOauthOrganization,
} from '../chat-oauth/legacy-chat-oauth.config';
import {
  decodeLegacyChatOauthState,
  peekLegacyChatOauthStateEnvironmentId,
} from '../chat-oauth/legacy-chat-oauth-state';
import { ChatOauthCallbackCommand } from './chat-oauth-callback.command';
import { ChatOauthCallbackResult, ResponseTypeEnum } from './chat-oauth-callback.result';

type ResolvedCallbackRouting = {
  environmentId: string;
  subscriberId: string;
  providerId: ChatProviderIdEnum;
  integrationIdentifier?: string;
  subscriberVerified: boolean;
  hmacHash?: string;
};

/**
 * @deprecated Use the new channel management approach.
 * @see channel-endpoints and channel-connections modules
 */
@Injectable()
export class ChatOauthCallback {
  readonly SLACK_ACCESS_URL = 'https://slack.com/api/oauth.v2.access';
  readonly SCRIPT_CLOSE_TAB = '<script>window.close();</script>';

  constructor(
    private integrationRepository: IntegrationRepository,
    private environmentRepository: EnvironmentRepository,
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagsService: FeatureFlagsService,
    private createSubscriberUsecase: CreateOrUpdateSubscriberUseCase,
    private createChannelEndpoint: CreateChannelEndpoint,
    private logger: PinoLogger,
    private apiKeyRevocationService: ApiKeyRevocationService,
    private subscriberTokensRequirement: SubscriberTokensRequirement
  ) {
    this.logger.setContext(ChatOauthCallback.name);
  }

  async execute(command: ChatOauthCallbackCommand): Promise<ChatOauthCallbackResult> {
    const routingEnvironmentId = command.state
      ? peekLegacyChatOauthStateEnvironmentId(command.state)
      : command.environmentId;
    const organization = await resolveLegacyChatOauthOrganization(
      this.environmentRepository,
      this.organizationRepository,
      routingEnvironmentId
    );
    if (
      await this.subscriberTokensRequirement.isRequired({
        organizationId: organization._id,
        environmentId: routingEnvironmentId,
      })
    ) {
      throw subscriberTokenRequiredForSession();
    }

    const hmacRequiredEnabled = await isLegacySubscriberChatOauthHmacRequired(this.featureFlagsService, organization);

    const routing = await this.resolveRouting(command);
    const integration = await this.getIntegration(routing);
    const integrationCredentials = integration.credentials;
    const integrationHmacEnabled = integrationCredentials.hmac === true;

    assertLegacyChatOauthIntegrationHmacEnabled(hmacRequiredEnabled, integrationHmacEnabled);

    const { _organizationId, apiKeys } = await this.getEnvironment(routing.environmentId);

    assertLegacyChatOauthHmac({
      isHmacRequired:
        !routing.subscriberVerified && resolveLegacyChatOauthHmacRequired(hmacRequiredEnabled, integrationHmacEnabled),
      apiKeys: await this.apiKeyRevocationService.getSigningKeys({
        organizationId: _organizationId,
        environmentId: routing.environmentId,
        apiKeys,
      }),
      subscriberId: routing.subscriberId,
      externalHmacHash: routing.hmacHash,
    });

    const webhookUrl = await this.getWebhook(command.providerCode, routing, integrationCredentials);

    await this.createSubscriber(_organizationId, routing, webhookUrl, integration);

    if (integrationCredentials?.redirectUrl) {
      return { typeOfResponse: ResponseTypeEnum.URL, resultString: integrationCredentials.redirectUrl };
    }

    return { typeOfResponse: ResponseTypeEnum.HTML, resultString: this.SCRIPT_CLOSE_TAB };
  }

  /**
   * A signed `state` is the only thing that ties this callback to an OAuth URL
   * this API actually minted, so whatever it carries wins over the query string.
   */
  private async resolveRouting(command: ChatOauthCallbackCommand): Promise<ResolvedCallbackRouting> {
    if (!command.state) {
      this.logger.warn(
        {
          environmentId: command.environmentId,
          providerId: command.providerId,
          integrationIdentifier: command.integrationIdentifier,
        },
        `Legacy chat OAuth callback received without a signed state. ${LEGACY_CHAT_OAUTH_MIGRATION_HINT}`
      );

      return {
        environmentId: command.environmentId,
        subscriberId: command.subscriberId,
        providerId: command.providerId,
        integrationIdentifier: command.integrationIdentifier,
        subscriberVerified: false,
        hmacHash: command.hmacHash,
      };
    }

    const stateEnvironmentId = peekLegacyChatOauthStateEnvironmentId(command.state);
    const state = decodeLegacyChatOauthState(command.state, await this.getSigningKeys(stateEnvironmentId));

    if (state.subscriberId !== command.subscriberId || state.providerId !== command.providerId) {
      throw new BadRequestException('OAuth state does not match the requested subscriber');
    }

    return {
      environmentId: state.environmentId,
      subscriberId: state.subscriberId,
      providerId: state.providerId,
      integrationIdentifier: state.integrationIdentifier,
      subscriberVerified: state.subscriberVerified === true,
    };
  }

  private async createSubscriber(
    organizationId: string,
    routing: ResolvedCallbackRouting,
    webhookUrl: string,
    integration: IntegrationEntity
  ): Promise<void> {
    await this.createSubscriberUsecase.execute(
      CreateOrUpdateSubscriberCommand.create({
        organizationId,
        environmentId: routing.environmentId,
        subscriberId: routing.subscriberId,
      })
    );

    await this.createChannelEndpoint.execute(
      CreateChannelEndpointCommand.create({
        organizationId: organizationId,
        environmentId: routing.environmentId,
        integrationIdentifier: integration.identifier,
        subscriberId: routing.subscriberId,
        type: ENDPOINT_TYPES.WEBHOOK,
        endpoint: {
          url: webhookUrl,
        },
      })
    );
  }

  private async getEnvironment(environmentId: string): Promise<EnvironmentEntity> {
    const environment = await this.environmentRepository.findOne({ _id: environmentId });

    if (environment == null) {
      throw new NotFoundException(CHAT_INTEGRATION_NOT_FOUND_MESSAGE);
    }

    return environment;
  }

  private async getSigningKeys(environmentId: string): Promise<string[]> {
    const environment = await this.getEnvironment(environmentId);

    return this.apiKeyRevocationService.getSigningKeys({
      organizationId: environment._organizationId,
      environmentId,
      apiKeys: environment.apiKeys,
    });
  }

  private async getWebhook(
    providerCode: string,
    routing: ResolvedCallbackRouting,
    integrationCredentials: ICredentialsDto
  ): Promise<string> {
    let redirectUri = `${process.env.API_ROOT_URL}/v1/subscribers/${routing.subscriberId}/credentials/${
      routing.providerId
    }/oauth/callback?environmentId=${routing.environmentId}`;

    if (routing.integrationIdentifier) {
      redirectUri = `${redirectUri}&integrationIdentifier=${routing.integrationIdentifier}`;
    }

    const body = {
      redirect_uri: redirectUri,
      code: providerCode,
      client_id: integrationCredentials.clientId,
      client_secret: integrationCredentials.secretKey,
    };
    const config = {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    };

    const res = await axios.post(this.SLACK_ACCESS_URL, body, config);
    const webhook = res.data?.incoming_webhook?.url;

    if (res?.data?.ok === false) {
      const metaData = res?.data?.response_metadata?.messages?.join(', ');
      throw new BadRequestException(
        `Provider ${routing.providerId} returned error ${res.data.error}${metaData ? `, metadata:${metaData}` : ''}`
      );
    }

    if (!webhook) {
      throw new BadRequestException(`Provider ${routing.providerId} did not return a webhook url`);
    }

    return webhook;
  }

  private async getIntegration(routing: ResolvedCallbackRouting): Promise<IntegrationEntity> {
    const query: Partial<IntegrationEntity> & { _environmentId: string } = {
      _environmentId: routing.environmentId,
      channel: ChannelTypeEnum.CHAT,
      providerId: routing.providerId,
    };

    if (routing.integrationIdentifier) {
      query.identifier = routing.integrationIdentifier;
    }

    const integration = await this.integrationRepository.findOne(query, undefined, {
      query: { sort: { createdAt: -1 } },
    });

    if (integration == null) {
      this.logger.warn(
        {
          environmentId: routing.environmentId,
          providerId: routing.providerId,
          integrationIdentifier: routing.integrationIdentifier,
        },
        'Legacy chat OAuth callback could not be resolved to an integration'
      );

      throw new NotFoundException(CHAT_INTEGRATION_NOT_FOUND_MESSAGE);
    }

    integration.credentials = decryptCredentials(integration.credentials);

    return integration;
  }
}
