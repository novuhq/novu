import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, encryptCredentials, PinoLogger } from '@novu/application-generic';
import {
  type AgentEntity,
  AgentIntegrationRepository,
  type AgentPicture,
  AgentRepository,
  type IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import {
  AuditActionEnum,
  ChatProviderIdEnum,
  SLACK_AGENT_BOT_EVENTS,
  SLACK_AGENT_DEFAULT_DESCRIPTION,
  SLACK_AGENT_OAUTH_SCOPES,
} from '@novu/shared';
import axios, { AxiosError } from 'axios';
import { env } from '../../../../config/env';
import { humanRelayProfile } from '../../../agents/human-relay/human-relay-identity';
import { agentIntegrationDetails, agentResource } from '../../../agents/shared/util/agent-audit';
import { AgentInboxFeaturesService } from '../../../human/services/agent-inbox-features.service';
import { agentPictureOrDefaultUrl, type MascotLook } from '../../../human/services/agent-picture-url';
import { integrationAuditView, integrationResource, integrationSecretFields } from '../../utils/integration-audit';
import { CHAT_OAUTH_CALLBACK_PATH } from '../generate-chat-oath-url/chat-oauth.constants';
import {
  GenerateSlackOauthUrl,
  SLACK_DEFAULT_OAUTH_SCOPES,
} from '../generate-chat-oath-url/generate-slack-oath-url/generate-slack-oauth-url.usecase';
import { SlackQuickSetupCommand } from './slack-quick-setup.command';

type SlackManifestError = {
  message: string;
  pointer: string;
};

type SlackManifestCreateResponse = {
  ok: boolean;
  error?: string;
  errors?: SlackManifestError[];
  app_id?: string;
  credentials?: {
    client_id: string;
    client_secret: string;
    verification_token: string;
    signing_secret: string;
  };
  oauth_authorize_url?: string;
};

type SlackIconSetResponse = {
  ok: boolean;
  error?: string;
};

export type SlackQuickSetupResult = { appId?: string };

const SLACK_NOTIFICATIONS_DEFAULT_DESCRIPTION = 'Notifications sent with Novu';

/** The longest short description Slack takes in an app manifest. */
const SLACK_DESCRIPTION_MAX_LENGTH = 140;

/** A setup waits this long for an app's icon, on top of the wait for the app itself. */
const SLACK_ICON_TIMEOUT_MS = 3000;

@Injectable()
export class SlackQuickSetup {
  private readonly SLACK_MANIFEST_CREATE_URL = 'https://slack.com/api/apps.manifest.create';
  private readonly SLACK_ICON_SET_URL = 'https://slack.com/api/apps.icon.set';

  constructor(
    private integrationRepository: IntegrationRepository,
    private agentIntegrationRepository: AgentIntegrationRepository,
    private agentRepository: AgentRepository,
    private agentInboxFeatures: AgentInboxFeaturesService,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(SlackQuickSetup.name);
  }

  async execute(command: SlackQuickSetupCommand): Promise<SlackQuickSetupResult> {
    const integration = await this.integrationRepository.findOne({
      _id: command.integrationId,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
    });

    if (!integration) {
      throw new NotFoundException(`Integration ${command.integrationId} not found`);
    }

    if (integration.providerId !== ChatProviderIdEnum.Slack) {
      throw new BadRequestException('Slack quick setup is only supported for Slack integrations');
    }

    const { agentId } = command;
    const agent = agentId ? await this.findAgent(command, agentId) : null;
    const nameFallback = agent?.runtime === 'human_relay' ? 'Agent' : 'Novu Bot';
    const appName = command.appName?.trim() || integration.name || nameFallback;
    const manifest = agentId
      ? this.buildManifest(appName, integration.identifier, agentId, this.resolveDescription(agent), nameFallback)
      : this.buildNotificationManifest(appName, nameFallback);

    this.logger.info(`Slack quick setup: creating app for integrationId=${command.integrationId}`);

    const slackResponse = await this.callManifestCreate(command.configToken, manifest);

    if (!slackResponse.ok || !slackResponse.credentials || !slackResponse.app_id) {
      throw new BadRequestException(this.describeCreateFailure(slackResponse));
    }

    const { client_id, client_secret, signing_secret } = slackResponse.credentials;

    if (agentId) {
      const link = await this.ensureAgentIntegrationLink(command, agentId);

      // A link this setup made is the integration added to the agent, recorded as adding it would be; recorded now,
      // so saving the credentials below can't hide it by failing.
      if (link) {
        await this.auditLogService.record(command.organizationId, () => ({
          action: AuditActionEnum.AGENT_INTEGRATION_ADDED,
          environmentId: command.environmentId,
          resource: agentResource({ _id: agentId, identifier: agent?.identifier, name: agent?.name }),
          details: agentIntegrationDetails(integration),
        }));
      }
    }

    const credentials = await this.saveCredentials(
      command,
      client_id,
      client_secret,
      signing_secret,
      slackResponse.app_id
    );

    // The quick setup is one change to the integration: new app credentials, switched on.
    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.INTEGRATION_UPDATED,
      environmentId: command.environmentId,
      resource: integrationResource(integration),
      before: integrationAuditView(integration),
      after: integrationAuditView({ ...integration, credentials, active: true }),
      secretFields: integrationSecretFields(integration.providerId),
    }));

    this.logger.info(`Slack quick setup: credentials saved for integrationId=${command.integrationId}`);

    if (agentId && agent?.runtime === 'human_relay') {
      // Only an agent with no picture of its own shows its mascot, so only then is its look asked for.
      const look = agent.picture?.storageKey
        ? null
        : await this.agentInboxFeatures.mascotLookOf({ _organizationId: command.organizationId, look: agent.look });
      await this.setAppIcon(command, agentId, slackResponse.app_id, agent.picture, look);
    }

    return { appId: slackResponse.app_id };
  }

  private describeCreateFailure(slackResponse: SlackManifestCreateResponse): string {
    const errorDetails =
      slackResponse.errors && slackResponse.errors.length > 0
        ? ` Details: ${slackResponse.errors.map((e) => `${e.pointer}: ${e.message}`).join('; ')}`
        : '';
    const baseError = slackResponse.error ?? 'unknown error';
    let hint = '';
    if (baseError === 'invalid_token' || baseError === 'token_expired') {
      hint = ' Make sure your App Configuration Token is valid and has not expired.';
    } else if (baseError === 'invalid_manifest') {
      hint = ' The manifest schema was rejected by Slack.';
    }

    return `Slack app creation failed: ${baseError}.${hint}${errorDetails}`;
  }

  /** Links the integration to the agent when it isn't yet; returns the link only when it made one. */
  private async ensureAgentIntegrationLink(
    command: SlackQuickSetupCommand,
    agentId: string
  ): Promise<{ _id: string } | undefined> {
    const existing = await this.agentIntegrationRepository.findOne(
      {
        _agentId: agentId,
        _integrationId: command.integrationId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_id']
    );

    if (existing) {
      return undefined;
    }

    const linkedElsewhere = await this.agentIntegrationRepository.findOne(
      {
        _integrationId: command.integrationId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_agentId']
    );

    if (linkedElsewhere) {
      throw new ConflictException('Integration is already linked to a different agent');
    }

    // Revives a tombstoned (disconnected) link when one exists for this pair —
    // a plain create would violate the unique (_agentId, _integrationId) index.
    return this.agentIntegrationRepository.createOrReviveLink({
      agentId,
      integrationId: command.integrationId,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });
  }

  /**
   * Slack rejects display_name values that are or contain the reserved word "slack"
   * (case-insensitive). Strip it and fall back to a safe default when nothing is left.
   */
  private sanitizeBotDisplayName(name: string, fallback: string): string {
    const sanitized = name.replace(/slack/gi, '').trim();

    return sanitized.length > 0 ? sanitized : fallback;
  }

  private async findAgent(
    command: SlackQuickSetupCommand,
    agentId: string
  ): Promise<Pick<AgentEntity, 'name' | 'identifier' | 'runtime' | 'description' | 'picture' | 'look'> | null> {
    return this.agentRepository.findOne(
      { _id: agentId, _environmentId: command.environmentId, _organizationId: command.organizationId },
      ['name', 'identifier', 'runtime', 'description', 'picture', 'look']
    );
  }

  /**
   * A Human agent speaks as itself when its operator wrote a description. With none, the Slack
   * app says "AI agent" rather than the Novu default used by every other agent.
   */
  private resolveDescription(agent: { runtime?: string; description?: string } | null): string {
    const description = agent?.runtime === 'human_relay' ? humanRelayProfile(agent).description : undefined;
    if (description) {
      return description.slice(0, SLACK_DESCRIPTION_MAX_LENGTH);
    }

    if (agent?.runtime === 'human_relay') {
      return 'AI agent';
    }

    return SLACK_AGENT_DEFAULT_DESCRIPTION;
  }

  /**
   * A notifications app only sends messages: it installs through Novu's OAuth callback with the scopes Novu
   * asks for when a subscriber connects Slack, and has no event or interactivity webhook.
   */
  private buildNotificationManifest(botName: string, nameFallback: string): object {
    const displayName = this.sanitizeBotDisplayName(botName, nameFallback);

    return {
      display_information: {
        name: displayName,
        description: SLACK_NOTIFICATIONS_DEFAULT_DESCRIPTION,
      },
      features: {
        bot_user: {
          display_name: displayName,
          always_online: true,
        },
      },
      oauth_config: {
        // The same callback the OAuth link sends Slack back to, so the installation isn't rejected.
        redirect_urls: [GenerateSlackOauthUrl.buildRedirectUri()],
        scopes: {
          bot: [...SLACK_DEFAULT_OAUTH_SCOPES, 'incoming-webhook'],
        },
      },
      settings: {
        org_deploy_enabled: false,
        socket_mode_enabled: false,
        // Notification tokens are long-lived, the same as an app set up by hand.
        token_rotation_enabled: false,
      },
    };
  }

  private buildManifest(
    botName: string,
    integrationIdentifier: string,
    agentId: string,
    description: string,
    nameFallback: string
  ): object {
    // Slack must reach both the OAuth callback and the agent webhook over the
    // public internet — so `api.novu.localhost` and any LAN-only hostname are
    // unreachable. `AGENT_API_HOSTNAME` (e.g. an ngrok URL) takes precedence
    // over the standard `API_ROOT_URL` so a tunnelled API can be addressed
    // without rewriting the regular root URL. Matches the convention already
    // used by the Telegram and WhatsApp webhook configurators.
    const apiBaseUrl = (env.AGENT_API_HOSTNAME ?? env.API_ROOT_URL ?? 'https://api.novu.co').replace(/\/$/, '');
    const oauthCallbackUrl = `${apiBaseUrl}${CHAT_OAUTH_CALLBACK_PATH}`;
    const displayName = this.sanitizeBotDisplayName(botName, nameFallback);

    const webhookUrl = `${apiBaseUrl}/v1/agents/${agentId}/webhook/${integrationIdentifier}`;

    return {
      display_information: {
        name: displayName,
        description,
      },
      features: {
        app_home: {
          home_tab_enabled: false,
          messages_tab_enabled: true,
          messages_tab_read_only_enabled: false,
        },
        agent_view: {
          agent_description: description,
        },
        bot_user: {
          display_name: displayName,
          always_online: true,
        },
      },
      oauth_config: {
        redirect_urls: [oauthCallbackUrl],
        scopes: {
          bot: [...SLACK_AGENT_OAUTH_SCOPES],
        },
      },
      settings: {
        event_subscriptions: {
          request_url: webhookUrl,
          bot_events: [...SLACK_AGENT_BOT_EVENTS],
        },
        interactivity: {
          is_enabled: true,
          request_url: webhookUrl,
        },
        org_deploy_enabled: false,
        socket_mode_enabled: false,
        token_rotation_enabled: true,
      },
    };
  }

  private async callManifestCreate(configToken: string, manifest: object): Promise<SlackManifestCreateResponse> {
    try {
      const params = new URLSearchParams({
        token: configToken,
        manifest: JSON.stringify(manifest),
      });

      const response = await axios.post<SlackManifestCreateResponse>(
        this.SLACK_MANIFEST_CREATE_URL,
        params.toString(),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          timeout: 5000,
        }
      );

      return response.data;
    } catch (error) {
      const message = error instanceof AxiosError ? (error.response?.data?.error ?? error.message) : String(error);
      throw new BadRequestException(`Failed to create Slack app: ${message}`);
    }
  }

  /**
   * Gives a Human agent's new app its picture, else its mascot in the look its mascots show, else the default
   * picture. The token that can do this is at hand only now, so there is one try, and a failure is only logged:
   * the app works without an icon. That is also why an app keeps the icon it was made with. Slack doesn't say
   * whether it takes this kind of token here, and a picture under 512px comes back as `invalid_icon_size`.
   */
  private async setAppIcon(
    command: SlackQuickSetupCommand,
    agentId: string,
    appId: string,
    picture: AgentPicture | undefined,
    look: MascotLook | null
  ): Promise<void> {
    try {
      const url = agentPictureOrDefaultUrl({ _id: agentId, _environmentId: command.environmentId, picture }, look);
      const params = new URLSearchParams({ token: command.configToken, app_id: appId, url });

      const { data } = await axios.post<SlackIconSetResponse>(this.SLACK_ICON_SET_URL, params.toString(), {
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        timeout: SLACK_ICON_TIMEOUT_MS,
      });

      if (!data?.ok) {
        this.logger.warn(
          { integrationId: command.integrationId, reason: data?.error },
          'Slack quick setup: Slack refused the app icon.'
        );
      }
    } catch (error) {
      // The request carries the token, so only the message is logged, never the error itself.
      this.logger.warn(
        { integrationId: command.integrationId, reason: error instanceof Error ? error.message : String(error) },
        'Slack quick setup: could not set the app icon.'
      );
    }
  }

  private async saveCredentials(
    command: SlackQuickSetupCommand,
    clientId: string,
    clientSecret: string,
    signingSecret: string,
    applicationId?: string
  ): Promise<IntegrationEntity['credentials']> {
    const credentials = encryptCredentials({
      clientId,
      secretKey: clientSecret,
      signingSecret,
      ...(applicationId && { applicationId }),
    });

    await this.integrationRepository.update(
      { _id: command.integrationId, _environmentId: command.environmentId, _organizationId: command.organizationId },
      {
        $set: {
          credentials,
          active: true,
        },
      }
    );

    return credentials;
  }
}
