import { randomBytes } from 'node:crypto';
import {
  BadGatewayException,
  BadRequestException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuditLogService, decryptCredentials, encryptSecret } from '@novu/application-generic';
import { IntegrationRepository } from '@novu/dal';
import { AuditActionEnum, ChatProviderIdEnum } from '@novu/shared';
import Axios from 'axios';

import { humanRelayProfile } from '../../agents/human-relay/human-relay-identity';
import { AgentInboxFeaturesService } from '../../human/services/agent-inbox-features.service';
import { integrationResource } from '../../integrations/utils/integration-audit';
import { TelegramAgentLinkResolver } from '../telegram-agent-link.resolver';
import { TelegramBotProfile } from '../telegram-bot-profile.service';
import {
  buildAgentTelegramWebhookUrl,
  buildIntegrationTelegramWebhookUrl,
  buildTelegramBotApiUrl,
} from '../telegram-webhook.utils';
import { ConfigureTelegramWebhookCommand } from './configure-telegram-webhook.command';

const TELEGRAM_API_TIMEOUT_MS = 10_000;
const TELEGRAM_MAX_RETRIES = 3;
const TELEGRAM_RETRY_DELAY_BASE_MS = 500;
const TELEGRAM_AGENT_WEBHOOK_ALLOWED_UPDATES = [
  'message',
  'edited_message',
  'channel_post',
  'edited_channel_post',
  'message_reaction',
  'message_reaction_count',
  'inline_query',
  'chosen_inline_result',
  'callback_query',
  'shipping_query',
  'pre_checkout_query',
  'purchased_paid_media',
  'poll',
  'poll_answer',
  'my_chat_member',
  'chat_member',
  'chat_join_request',
  'chat_boost',
  'removed_chat_boost',
  'managed_bot',
] as const;

/** Integration-only webhooks only need message updates for `/start` subscriber linking. */
const TELEGRAM_INTEGRATION_WEBHOOK_ALLOWED_UPDATES = ['message'] as const;

interface TelegramSetWebhookResult {
  webhookUrl: string;
  configuredAt: string;
  botUsername: string;
}

interface TelegramApiResponse {
  ok: boolean;
  description?: string;
}

interface TelegramGetMeResponse {
  ok: boolean;
  result?: {
    username?: string;
  };
  description?: string;
}

@Injectable()
export class ConfigureTelegramWebhook {
  constructor(
    private readonly integrationRepository: IntegrationRepository,
    private readonly agentLinkResolver: TelegramAgentLinkResolver,
    private readonly botProfile: TelegramBotProfile,
    private readonly agentInboxFeatures: AgentInboxFeaturesService,
    private readonly auditLogService: AuditLogService
  ) {}

  async execute(command: ConfigureTelegramWebhookCommand): Promise<TelegramSetWebhookResult> {
    const integration = await this.integrationRepository.findOne(
      {
        identifier: command.integrationIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      '_id identifier name credentials providerId'
    );

    if (!integration) {
      throw new NotFoundException(`Integration ${command.integrationIdentifier} not found`);
    }

    if (integration.providerId !== ChatProviderIdEnum.Telegram) {
      throw new BadRequestException('Integration is not a Telegram provider');
    }

    const decrypted = decryptCredentials(integration.credentials as Record<string, string>);
    const botToken = decrypted.apiToken as string | undefined;

    if (!botToken) {
      throw new UnprocessableEntityException(
        'Bot Token is missing from integration credentials. Please save the Bot Token first.'
      );
    }

    const agent = await this.agentLinkResolver.resolveOptional({
      integrationId: integration._id,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      botToken,
    });

    const webhookUrl = agent
      ? buildAgentTelegramWebhookUrl(agent.agentId, integration.identifier)
      : buildIntegrationTelegramWebhookUrl(command.environmentId, integration.identifier);
    this.assertHttps(webhookUrl);

    const secretToken = randomBytes(32).toString('hex');
    const allowedUpdates = agent
      ? [...TELEGRAM_AGENT_WEBHOOK_ALLOWED_UPDATES]
      : [...TELEGRAM_INTEGRATION_WEBHOOK_ALLOWED_UPDATES];

    // Before the webhook moves, so Telegram refusing the bot here changes nothing.
    const botUsername = await this.callGetMe(botToken);

    await this.callSetWebhook(botToken, webhookUrl, secretToken, allowedUpdates);

    // A Human agent speaks as itself, so the bot takes the name, description and picture its operator gave it.
    // With no picture, a bot that has no photo yet takes the agent's mascot, in the look its mascots show.
    if (agent?.agentRuntime === 'human_relay') {
      const mascot = agent.agentPicture
        ? null
        : await this.agentInboxFeatures.mascotLookOf({
            _organizationId: command.organizationId,
            look: agent.agentLook,
          });

      await this.botProfile.apply(botToken, {
        ...humanRelayProfile({ name: agent.agentName, description: agent.agentDescription }),
        picture: agent.agentPicture ?? 'default-if-none',
        mascot,
      });
    }

    // Last, so a failure anywhere above can't leave a saved secret that belongs to a bot the caller then gives up on.
    const savedSecretToken = encryptSecret(secretToken);
    await this.integrationRepository.update(
      {
        _id: integration._id,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      { $set: { 'credentials.token': savedSecretToken } }
    );

    // Set outside the integration update, so recorded here: a secret, shown only as changed.
    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.INTEGRATION_UPDATED,
      environmentId: command.environmentId,
      resource: integrationResource(integration),
      before: { credentials: { token: integration.credentials?.token } },
      after: { credentials: { token: savedSecretToken } },
    }));

    return { webhookUrl, configuredAt: new Date().toISOString(), botUsername };
  }

  private assertHttps(url: string): void {
    if (!url.startsWith('https://')) {
      throw new BadRequestException(
        'Telegram webhooks require an HTTPS URL. Set API_ROOT_URL to a public HTTPS address.'
      );
    }
  }

  private async callGetMe(botToken: string): Promise<string> {
    const telegramUrl = buildTelegramBotApiUrl(botToken, 'getMe');
    let lastError: unknown;

    for (let attempt = 0; attempt < TELEGRAM_MAX_RETRIES; attempt++) {
      try {
        const { data } = await Axios.get<TelegramGetMeResponse>(telegramUrl, {
          timeout: TELEGRAM_API_TIMEOUT_MS,
          maxRedirects: 0,
          validateStatus: () => true,
        });

        if (!data.ok || !data.result?.username) {
          throw new BadGatewayException(`Telegram getMe failed: ${data.description ?? 'username not returned'}`);
        }

        return data.result.username;
      } catch (err) {
        if (err instanceof BadGatewayException) throw err;

        lastError = err;

        if (attempt < TELEGRAM_MAX_RETRIES - 1) {
          await new Promise((resolve) => {
            setTimeout(resolve, TELEGRAM_RETRY_DELAY_BASE_MS * 2 ** attempt);
          });
        }
      }
    }

    const message = lastError instanceof Error ? lastError.message : String(lastError);
    throw new BadGatewayException(`Failed to reach Telegram API (getMe): ${message}`);
  }

  private async callSetWebhook(
    botToken: string,
    url: string,
    secretToken: string,
    allowedUpdates: readonly string[]
  ): Promise<void> {
    const telegramUrl = buildTelegramBotApiUrl(botToken, 'setWebhook');
    let lastError: unknown;

    for (let attempt = 0; attempt < TELEGRAM_MAX_RETRIES; attempt++) {
      try {
        const { data } = await Axios.post<TelegramApiResponse>(
          telegramUrl,
          { url, secret_token: secretToken, allowed_updates: allowedUpdates },
          {
            timeout: TELEGRAM_API_TIMEOUT_MS,
            maxRedirects: 0,
            validateStatus: () => true,
          }
        );

        if (!data.ok) {
          throw new BadGatewayException(
            `Telegram rejected the webhook registration: ${data.description ?? 'unknown error'}`
          );
        }

        return;
      } catch (err) {
        if (err instanceof BadGatewayException) throw err;

        lastError = err;

        if (attempt < TELEGRAM_MAX_RETRIES - 1) {
          await new Promise((resolve) => {
            setTimeout(resolve, TELEGRAM_RETRY_DELAY_BASE_MS * 2 ** attempt);
          });
        }
      }
    }

    const message = lastError instanceof Error ? lastError.message : String(lastError);
    throw new BadGatewayException(`Failed to reach Telegram API: ${message}`);
  }
}
