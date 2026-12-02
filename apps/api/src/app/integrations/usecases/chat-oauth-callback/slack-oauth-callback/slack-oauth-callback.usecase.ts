import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  buildConnectionAuthFromOAuth,
  decryptCredentials,
  GetNovuProviderCredentials,
  GetNovuProviderCredentialsCommand,
  SLACK_OAUTH_ACCESS_URL,
} from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  AgentRepository,
  ChannelConnectionEntity,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  ChannelTypeEnum,
  EnvironmentRepository,
  ICredentialsEntity,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import axios from 'axios';
import {
  assertCanReconnectChannelConnection,
  assertCanWriteConnection,
  resolveCallerContextKeys,
  WorkspaceTarget,
} from '../../../../channel-connections/usecases/channel-connection.utils';
import { CreateChannelConnectionCommand } from '../../../../channel-connections/usecases/create-channel-connection/create-channel-connection.command';
import { CreateChannelConnection } from '../../../../channel-connections/usecases/create-channel-connection/create-channel-connection.usecase';
import { UpdateChannelConnectionCommand } from '../../../../channel-connections/usecases/update-channel-connection/update-channel-connection.command';
import { UpdateChannelConnection } from '../../../../channel-connections/usecases/update-channel-connection/update-channel-connection.usecase';
import { CreateChannelEndpointCommand } from '../../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.command';
import { CreateChannelEndpoint } from '../../../../channel-endpoints/usecases/create-channel-endpoint/create-channel-endpoint.usecase';
import { AgentInboxFeaturesService } from '../../../../human/services/agent-inbox-features.service';
import { buildHumanDashboardUrl } from '../../../../shared/helpers/resolve-human-dashboard-base-url';
import { renderConnectionResultPage } from '../../../../shared/html/connection-result-page';
import { peekOAuthStatePayload } from '../../generate-chat-oath-url/chat-oauth-state.util';
import {
  GenerateSlackOauthUrl,
  StateData,
} from '../../generate-chat-oath-url/generate-slack-oath-url/generate-slack-oauth-url.usecase';
import { ChatOauthCallbackResult, ResponseTypeEnum } from '../chat-oauth-callback.response';
import { SlackOauthCallbackCommand } from './slack-oauth-callback.command';

const SLACK_PROVIDER_IDS: string[] = [ChatProviderIdEnum.Slack, ChatProviderIdEnum.Novu];

type SlackOAuthAuthData = {
  authed_user?: { id?: string };
  incoming_webhook?: { url: string };
};

@Injectable()
export class SlackOauthCallback {
  constructor(
    private integrationRepository: IntegrationRepository,
    private environmentRepository: EnvironmentRepository,
    private getNovuProviderCredentials: GetNovuProviderCredentials,
    private channelConnectionRepository: ChannelConnectionRepository,
    private createChannelConnection: CreateChannelConnection,
    private updateChannelConnection: UpdateChannelConnection,
    private createChannelEndpoint: CreateChannelEndpoint,
    private channelEndpointRepository: ChannelEndpointRepository,
    private agentIntegrationRepository: AgentIntegrationRepository,
    private agentRepository: AgentRepository,
    private agentInboxFeatures: AgentInboxFeaturesService
  ) {}

  async execute(command: SlackOauthCallbackCommand): Promise<ChatOauthCallbackResult> {
    const stateData = await this.decodeSlackState(command.state);
    const integration = await this.getIntegration(stateData);
    const credentials = await this.getIntegrationCredentials(integration);
    const target = stateData.mode === 'link_user' ? null : await this.resolveWorkspaceTarget(stateData, integration);

    const authData = await this.exchangeCodeForAuthData(command.providerCode, credentials);

    if (stateData.mode === 'link_user') {
      await this.linkUserEndpoint(stateData, integration, authData);
    } else if (authData.incoming_webhook) {
      /*
       * Incoming webhooks are handled differently from workspace connections:
       *
       * - Incoming webhook: Creates a stateless endpoint tied to a specific subscriber
       *   using only the webhook URL. This provides direct message delivery.
       *
       * - Workspace connection: Uses access_token for broader workspace access
       *   and is not tied to a specific subscriber.
       *
       * While authData contains both access_token and channel_id, we intentionally
       * use only the webhook URL to maintain clear separation of concerns.
       */
      await this.createIncomingWebhookEndpoint(stateData, integration, authData);
    } else if (target) {
      const connection = await this.upsertWorkspaceConnection(stateData, integration, target, authData);
      if (stateData.autoLinkUser === true && stateData.subscriberId && authData.authed_user?.id) {
        await this.autoLinkUser(stateData, integration, connection, {
          subscriberId: stateData.subscriberId,
          slackUserId: authData.authed_user.id,
        });
      }
    }

    const humanRelayUrl = await this.humanRelayResultUrl(integration, 'connected');
    if (humanRelayUrl) {
      return { type: ResponseTypeEnum.URL, result: humanRelayUrl };
    }

    if (credentials.redirectUrl) {
      return { type: ResponseTypeEnum.URL, result: credentials.redirectUrl };
    }

    return {
      type: ResponseTypeEnum.HTML,
      result: renderConnectionResultPage({
        status: 'success',
        title: 'Connection complete',
        heading: "You're all set",
        message: 'Your Slack workspace is connected and ready to use.',
      }),
    };
  }

  /**
   * Where an Agent Inbox Slack install should land when the callback cannot finish.
   * Returns null for every other Slack app, and for a state we cannot read, so those
   * callers keep their existing error response.
   */
  async resolveHumanRelayErrorRedirect(state: string): Promise<string | null> {
    try {
      const preliminary = peekOAuthStatePayload<{ providerId?: ChatProviderIdEnum }>(state);
      if (!preliminary.providerId || !SLACK_PROVIDER_IDS.includes(preliminary.providerId)) {
        return null;
      }

      const stateData = await this.decodeSlackState(state);
      const integration = await this.getIntegration(stateData);

      return await this.humanRelayResultUrl(integration, 'error');
    } catch {
      return null;
    }
  }

  /**
   * Agent Inbox installs always return to the public result page, including ones already
   * in a workspace. A Slack app can be linked to more than one agent, so any `human_relay`
   * link is enough — picking a single link can miss the Agent Inbox agent.
   */
  private async humanRelayResultUrl(
    integration: IntegrationEntity,
    status: 'connected' | 'error'
  ): Promise<string | null> {
    const links = await this.agentIntegrationRepository.find(
      {
        _integrationId: integration._id,
        _environmentId: integration._environmentId,
        _organizationId: integration._organizationId,
      },
      ['_agentId']
    );
    const agentIds = links.flatMap((link) => (link._agentId ? [link._agentId] : []));
    if (agentIds.length === 0) {
      return null;
    }

    const humanRelay = await this.agentRepository.findOne(
      {
        _id: { $in: agentIds },
        runtime: 'human_relay',
        _environmentId: integration._environmentId,
        _organizationId: integration._organizationId,
      },
      ['_id', '_organizationId', 'look']
    );
    if (!humanRelay) {
      return null;
    }

    // The page has nothing else to tell whose agent it is, so the link carries the look its mascot shows there.
    const look = await this.agentInboxFeatures.mascotLookOf(humanRelay);

    return buildHumanDashboardUrl('/connect/slack/result', {
      status,
      ...(look ? { shape: look.shape, color: look.color } : {}),
    });
  }

  /** Finds the connection a connect flow would write and checks the caller may write it, before any provider call. */
  private async resolveWorkspaceTarget(stateData: StateData, integration: IntegrationEntity): Promise<WorkspaceTarget> {
    const subscriberId = stateData.connectionMode === 'shared' ? undefined : stateData.subscriberId;
    const existingConnection = await this.findExistingConnection(stateData, integration, subscriberId);
    assertCanWriteConnection(stateData, existingConnection);

    // Moving a connection between Slack integrations is fine; turning another provider's connection into a Slack one is not.
    if (existingConnection?.providerId && !SLACK_PROVIDER_IDS.includes(existingConnection.providerId)) {
      throw new ConflictException(
        `Channel connection "${existingConnection.identifier}" belongs to a ${existingConnection.providerId} integration`
      );
    }

    return { subscriberId, existingConnection };
  }

  private async upsertWorkspaceConnection(
    stateData: StateData,
    integration: IntegrationEntity,
    { subscriberId, existingConnection }: WorkspaceTarget,
    authData: {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      team: { id: string; name: string };
      bot_user_id?: string;
    }
  ): Promise<ChannelConnectionEntity> {
    const auth = buildConnectionAuthFromOAuth(authData);
    // `bot_user_id` (the bot's Slack `U…` identity in this workspace) is required for channel-mention
    // detection in multi-workspace mode — persist it so the inbound adapter can bind it per request.
    const workspace = { id: authData.team.id, name: authData.team.name, botUserId: authData.bot_user_id };

    if (existingConnection) {
      return await this.updateChannelConnection.execute(
        UpdateChannelConnectionCommand.create({
          identifier: existingConnection.identifier,
          channelConnectionId: existingConnection._id,
          organizationId: stateData.organizationId,
          environmentId: stateData.environmentId,
          auth,
          workspace,
          // Written with every token, so the two always come from the same Slack app; a reconnect through another integration moves the connection there.
          integrationIdentifier: integration.identifier,
        })
      );
    }

    return await this.createChannelConnection.execute(
      CreateChannelConnectionCommand.create({
        identifier: stateData.identifier,
        organizationId: stateData.organizationId,
        environmentId: stateData.environmentId,
        integrationIdentifier: integration.identifier,
        subscriberId,
        context: stateData.context,
        contextKeys: stateData.contextKeys,
        connectionMode: stateData.connectionMode,
        auth,
        workspace,
      })
    );
  }

  private async findExistingConnection(
    stateData: StateData,
    integration: IntegrationEntity,
    subscriberId: string | undefined
  ): Promise<ChannelConnectionEntity | null> {
    const contextKeys = resolveCallerContextKeys(stateData);

    if (stateData.identifier) {
      const connectionByIdentifier = await this.channelConnectionRepository.findOne({
        identifier: stateData.identifier,
        _organizationId: stateData.organizationId,
        _environmentId: stateData.environmentId,
      });

      if (connectionByIdentifier) {
        assertCanReconnectChannelConnection(connectionByIdentifier, {
          subscriberId: stateData.subscriberId,
          contextKeys,
        });

        return connectionByIdentifier;
      }
    }

    const contextQuery = this.channelConnectionRepository.buildContextExactMatchQuery(contextKeys);

    return await this.channelConnectionRepository.findOne({
      _organizationId: stateData.organizationId,
      _environmentId: stateData.environmentId,
      integrationIdentifier: integration.identifier,
      subscriberId,
      ...contextQuery,
    });
  }

  /**
   * Links the Slack user who authorized the install, unless they already are: on this integration, or through
   * this connection on the integration it moved from. A second link would deliver every message twice.
   */
  private async autoLinkUser(
    stateData: StateData,
    integration: IntegrationEntity,
    connection: ChannelConnectionEntity,
    { subscriberId, slackUserId }: { subscriberId: string; slackUserId: string }
  ): Promise<void> {
    const existingLink = await this.channelEndpointRepository.findOne(
      {
        _environmentId: stateData.environmentId,
        _organizationId: stateData.organizationId,
        type: ENDPOINT_TYPES.SLACK_USER,
        'endpoint.userId': slackUserId,
        $or: [{ integrationIdentifier: integration.identifier }, { connectionIdentifier: connection.identifier }],
      },
      '_id'
    );
    if (existingLink) {
      return;
    }

    await this.createChannelEndpoint.execute(
      CreateChannelEndpointCommand.create({
        organizationId: stateData.organizationId,
        environmentId: stateData.environmentId,
        integrationIdentifier: integration.identifier,
        connectionIdentifier: connection.identifier,
        subscriberId,
        context: stateData.context,
        contextKeys: stateData.contextKeys,
        type: ENDPOINT_TYPES.SLACK_USER,
        endpoint: { userId: slackUserId },
        // userId comes from the verified Slack OAuth token exchange.
        platformIdentityVerified: true,
      })
    );
  }

  private async linkUserEndpoint(
    stateData: StateData,
    integration: IntegrationEntity,
    authData: SlackOAuthAuthData
  ): Promise<void> {
    if (!stateData.subscriberId) {
      throw new BadRequestException('subscriberId is required for link_user mode');
    }

    const userId = authData.authed_user?.id;

    if (!userId) {
      throw new BadRequestException('Slack did not return a user ID in the OAuth response');
    }

    await this.createChannelEndpoint.execute(
      CreateChannelEndpointCommand.create({
        organizationId: stateData.organizationId,
        environmentId: stateData.environmentId,
        integrationIdentifier: integration.identifier,
        connectionIdentifier: stateData.identifier,
        subscriberId: stateData.subscriberId,
        context: stateData.context,
        contextKeys: stateData.contextKeys,
        type: ENDPOINT_TYPES.SLACK_USER,
        endpoint: { userId },
        // userId comes from the verified Slack OAuth token exchange.
        platformIdentityVerified: true,
      })
    );
  }

  private async createIncomingWebhookEndpoint(
    stateData: StateData,
    integration: IntegrationEntity,
    authData: SlackOAuthAuthData & { incoming_webhook: { url: string } }
  ): Promise<void> {
    if (!stateData.subscriberId) {
      throw new BadRequestException('subscriberId is required for incoming webhook');
    }

    await this.createChannelEndpoint.execute(
      CreateChannelEndpointCommand.create({
        organizationId: stateData.organizationId,
        environmentId: stateData.environmentId,
        context: stateData.context,
        contextKeys: stateData.contextKeys,
        integrationIdentifier: integration.identifier,
        subscriberId: stateData.subscriberId,
        type: ENDPOINT_TYPES.WEBHOOK,
        endpoint: {
          url: authData.incoming_webhook.url,
        },
      })
    );
  }

  private async getIntegration(stateData: StateData): Promise<IntegrationEntity> {
    const integration = await this.integrationRepository.findOne({
      _environmentId: stateData.environmentId,
      _organizationId: stateData.organizationId,
      channel: ChannelTypeEnum.CHAT,
      providerId: { $in: SLACK_PROVIDER_IDS },
      identifier: stateData.integrationIdentifier,
    });

    if (!integration) {
      throw new NotFoundException(
        `Slack integration not found: ${stateData.integrationIdentifier} in environment ${stateData.environmentId}`
      );
    }

    return integration;
  }

  private async getIntegrationCredentials(integration: IntegrationEntity): Promise<ICredentialsEntity> {
    if (integration.providerId === ChatProviderIdEnum.Novu) {
      return this.getDemoNovuSlackCredentials(integration);
    }

    if (!integration.credentials) {
      throw new NotFoundException(`Slack integration missing credentials `);
    }

    if (!integration.credentials.clientId || !integration.credentials.secretKey) {
      throw new NotFoundException(`Slack integration missing required OAuth credentials (clientId/clientSecret) `);
    }

    return integration.credentials;
  }

  private async getDemoNovuSlackCredentials(integration: IntegrationEntity): Promise<ICredentialsEntity> {
    return await this.getNovuProviderCredentials.execute(
      GetNovuProviderCredentialsCommand.create({
        channelType: integration.channel ?? ChannelTypeEnum.CHAT,
        providerId: integration.providerId,
        environmentId: integration._environmentId,
        organizationId: integration._organizationId,
        userId: 'system',
      })
    );
  }

  private async exchangeCodeForAuthData(providerCode: string, integrationCredentials: ICredentialsEntity) {
    const credentials = decryptCredentials(integrationCredentials);

    const body = {
      redirect_uri: GenerateSlackOauthUrl.buildRedirectUri(),
      code: providerCode,
      client_id: credentials.clientId,
      client_secret: credentials.secretKey,
    };

    const config = {
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    };

    const res = await axios.post(SLACK_OAUTH_ACCESS_URL, body, config);

    if (res?.data?.ok === false) {
      const metaData = res?.data?.response_metadata?.messages?.join(', ');

      throw new BadRequestException(`Slack OAuth error: ${res.data.error}${metaData ? `, metadata: ${metaData}` : ''}`);
    }

    return res.data;
  }

  private async decodeSlackState(state: string): Promise<StateData> {
    try {
      const preliminaryData = peekOAuthStatePayload<Partial<StateData>>(state);

      if (!preliminaryData.environmentId) {
        throw new BadRequestException('Invalid Slack state: missing environmentId');
      }

      const environment = await this.environmentRepository.findOne({
        _id: preliminaryData.environmentId,
        _organizationId: preliminaryData.organizationId,
      });

      if (!environment) {
        throw new NotFoundException(`Environment not found: ${preliminaryData.environmentId}`);
      }

      if (!environment.apiKeys?.length) {
        throw new NotFoundException(`Environment ${preliminaryData.environmentId} has no API keys`);
      }

      const environmentApiKey = environment.apiKeys[0].key;

      return await GenerateSlackOauthUrl.validateAndDecodeState(state, environmentApiKey);
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof NotFoundException) {
        throw error;
      }
      throw new BadRequestException('Invalid or expired Slack OAuth state parameter');
    }
  }
}
