import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  CreateOrUpdateSubscriberUseCase,
  GetNovuProviderCredentials,
  GetNovuProviderCredentialsCommand,
  PinoLogger,
} from '@novu/application-generic';
import { AgentIntegrationRepository, ICredentialsEntity, IntegrationEntity, SubscriberRepository } from '@novu/dal';
import {
  AgentPlatformEnum,
  agentPlatformEventScopes,
  ChannelTypeEnum,
  ChatProviderIdEnum,
  SLACK_AGENT_OAUTH_SCOPES,
} from '@novu/shared';
import { env } from '../../../../../config/env';
import { validateConnectionMode } from '../../../../channel-connections/usecases/channel-connection.utils';
import { ensureSubscriberProvisioned } from '../../../../channel-connections/usecases/ensure-connect-dashboard-subscriber';
import { NovuTokens } from '../../../../shared/services/novu-tokens.service';
import { CHAT_OAUTH_CALLBACK_PATH } from '../chat-oauth.constants';
import { ChatOAuthState, OAuthMode, signChatOAuthState } from '../chat-oauth-state';
import { GenerateSlackOauthUrlCommand } from './generate-slack-oauth-url.command';

export const SLACK_DEFAULT_OAUTH_SCOPES = [
  'chat:write',
  'chat:write.public',
  'channels:read',
  'groups:read',
  'users:read',
  'users:read.email',
  'files:write',
] as const;

export const SLACK_LINK_USER_OAUTH_SCOPES = ['identity.basic'] as const;

@Injectable()
export class GenerateSlackOauthUrl {
  private readonly SLACK_OAUTH_URL = 'https://slack.com/oauth/v2/authorize?';

  constructor(
    private novuTokens: NovuTokens,
    private getNovuProviderCredentials: GetNovuProviderCredentials,
    private subscriberRepository: SubscriberRepository,
    private agentIntegrationRepository: AgentIntegrationRepository,
    private createOrUpdateSubscriber: CreateOrUpdateSubscriberUseCase,
    private logger: PinoLogger
  ) {
    this.logger.setContext(GenerateSlackOauthUrl.name);
  }

  async execute(command: GenerateSlackOauthUrlCommand): Promise<string> {
    this.validateSubscriberIdOrContext(command);
    await this.assertResourceExists(command);

    const { clientId } = await this.getIntegrationCredentials(command.integration);
    const secureState = this.createSecureState(command);

    const resolvedScope = command.mode === 'link_user' ? undefined : await this.resolveBotScopes(command);

    // biome-ignore lint/style/noNonNullAssertion: Existing clientId assertion is outside this change.
    return this.getOAuthUrl(clientId!, secureState, resolvedScope, command.userScope, command.mode);
  }

  private async resolveBotScopes(command: GenerateSlackOauthUrlCommand): Promise<string[] | undefined> {
    if (command.scope !== undefined) {
      return command.scope;
    }

    const links = await this.agentIntegrationRepository.find(
      {
        _integrationId: command.integration._id,
        _environmentId: command.integration._environmentId,
        _organizationId: command.integration._organizationId,
      },
      ['_id', 'platformEvents']
    );

    if (!links.length) {
      return undefined;
    }

    // Forwarded platform events can need more than the agent scopes, e.g. Slack sends `link_shared` only with links:read.
    const forwarded = links.flatMap((link) => link.platformEvents?.forward ?? []);

    return [...new Set([...SLACK_AGENT_OAUTH_SCOPES, ...agentPlatformEventScopes(AgentPlatformEnum.SLACK, forwarded)])];
  }

  private validateSubscriberIdOrContext(command: GenerateSlackOauthUrlCommand): void {
    const { subscriberId, scope, connectionMode, context, contextKeys } = command;

    if (scope?.includes('incoming-webhook')) {
      if (!subscriberId) {
        throw new BadRequestException('subscriberId is required for incoming webhook');
      }
    }

    validateConnectionMode({ connectionMode, subscriberId, context, contextKeys });
  }

  private async assertResourceExists(command: GenerateSlackOauthUrlCommand) {
    const { subscriberId, organizationId, environmentId } = command;

    if (!subscriberId) {
      return;
    }

    await ensureSubscriberProvisioned({
      subscriberId,
      environmentId,
      organizationId,
      subscriberRepository: this.subscriberRepository,
      createOrUpdateSubscriber: this.createOrUpdateSubscriber,
    });
  }

  private async getOAuthUrl(
    clientId: string,
    secureState: string,
    scope?: string[],
    userScope?: string[],
    mode?: OAuthMode
  ): Promise<string> {
    const isLinkUser = mode === 'link_user';
    const oauthParams = new URLSearchParams({
      state: secureState,
      client_id: clientId,
      redirect_uri: GenerateSlackOauthUrl.buildRedirectUri(),
    });

    if (isLinkUser) {
      oauthParams.set('user_scope', userScope?.join(',') ?? SLACK_LINK_USER_OAUTH_SCOPES.join(','));
    } else {
      oauthParams.set('scope', scope?.join(',') ?? SLACK_DEFAULT_OAUTH_SCOPES.join(','));
    }

    return `${this.SLACK_OAUTH_URL}${oauthParams.toString()}`;
  }

  private createSecureState(command: GenerateSlackOauthUrlCommand): string {
    const { subscriberId, context, connectionIdentifier, mode, connectionMode, autoLinkUser, contextKeys } = command;
    const { _environmentId, _organizationId, identifier, providerId } = command.integration;

    // A session-validated context is carried as trusted keys; drop the raw payload
    // so a mismatched body.context can never ride along in the signed state.
    const hasContextKeys = Boolean(contextKeys?.length);

    const stateData: ChatOAuthState = {
      identifier: connectionIdentifier,
      subscriberId,
      context: hasContextKeys ? undefined : context,
      contextKeys: hasContextKeys ? contextKeys : undefined,
      environmentId: _environmentId,
      organizationId: _organizationId,
      integrationIdentifier: identifier,
      providerId: providerId as ChatProviderIdEnum,
      mode,
      connectionMode,
      autoLinkUser,
      canManageSharedConnections: command.canManageSharedConnections,
    };

    const secureState = signChatOAuthState(this.novuTokens, stateData);

    // Never log the full state or context — it carries tenant identifiers.
    // Log only non-sensitive routing fields for tracing.
    this.logger.info(
      {
        integrationIdentifier: stateData.integrationIdentifier,
        providerId: stateData.providerId,
        mode: stateData.mode,
        connectionMode: stateData.connectionMode,
        autoLinkUser: stateData.autoLinkUser,
        hasContext: Boolean(stateData.context),
        hasContextKeys: Boolean(stateData.contextKeys?.length),
      },
      'Slack OAuth secure state generated'
    );

    return secureState;
  }

  static buildRedirectUri(): string {
    // Must match exactly the redirect URL baked into the Slack app manifest
    // (see slack-quick-setup.usecase.ts). When AGENT_API_HOSTNAME is set
    // (typically a tunnel URL for local dev), both sides resolve to the
    // tunnel; otherwise both fall back to API_ROOT_URL.
    const rootUrl = env.AGENT_API_HOSTNAME ?? env.API_ROOT_URL;
    if (!rootUrl) {
      throw new Error('AGENT_API_HOSTNAME or API_ROOT_URL environment variable is required');
    }

    const baseUrl = rootUrl.replace(/\/$/, ''); // Remove trailing slash

    return `${baseUrl}${CHAT_OAUTH_CALLBACK_PATH}`;
  }

  private async getIntegrationCredentials(integration: IntegrationEntity): Promise<ICredentialsEntity> {
    if (integration.providerId === ChatProviderIdEnum.Novu) {
      return this.getDemoNovuSlackCredentials(integration);
    }

    if (!integration.credentials) {
      throw new NotFoundException(`Slack integration missing credentials `);
    }

    if (!integration.credentials.clientId) {
      throw new NotFoundException(`Slack integration missing required OAuth credentials (clientId) `);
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
}
