import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { AuditLogService, encryptSecret, PinoLogger, runWithoutAuditRecording } from '@novu/application-generic';
import { type IntegrationEntity, IntegrationRepository } from '@novu/dal';
import { AuditActionEnum, AuditSourceEnum, ChatProviderIdEnum } from '@novu/shared';
import { integrationResource } from '../../integrations/utils/integration-audit';
import { ConfigureTelegramWebhookCommand } from '../configure-telegram-webhook/configure-telegram-webhook.command';
import { ConfigureTelegramWebhook } from '../configure-telegram-webhook/configure-telegram-webhook.usecase';
import { IssueTelegramSubscriberLinkCommand } from '../issue-telegram-subscriber-link/issue-telegram-subscriber-link.command';
import { IssueTelegramSubscriberLink } from '../issue-telegram-subscriber-link/issue-telegram-subscriber-link.usecase';
import {
  InvalidTelegramMobileTokenError,
  TelegramMobileLinkTokenPayload,
  TelegramMobileLinkTokenService,
} from '../telegram-mobile-link-token.service';
import { ConsumeTelegramMobileLinkCommand } from './consume-telegram-mobile-link.command';

export interface ConsumeTelegramMobileLinkResult {
  success: true;
  botUsername: string;
  webhookUrl: string;
  deepLinkUrl?: string;
}

@Injectable()
export class ConsumeTelegramMobileLink {
  constructor(
    private readonly tokenService: TelegramMobileLinkTokenService,
    private readonly integrationRepository: IntegrationRepository,
    private readonly configureTelegramWebhookUsecase: ConfigureTelegramWebhook,
    private readonly issueTelegramSubscriberLink: IssueTelegramSubscriberLink,
    private readonly logger: PinoLogger,
    private readonly auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: ConsumeTelegramMobileLinkCommand): Promise<ConsumeTelegramMobileLinkResult> {
    const claimed = await this.claimToken(command.token);
    const payload = claimed.payload as TelegramMobileLinkTokenPayload;

    try {
      const integration = await this.integrationRepository.findOne(
        {
          _id: payload.iid,
          _environmentId: payload.env,
          _organizationId: payload.org,
        },
        '_id identifier name providerId credentials verificationError'
      );

      if (!integration) {
        throw new NotFoundException('Integration referenced by this link no longer exists.');
      }

      if (integration.providerId !== ChatProviderIdEnum.Telegram) {
        throw new BadRequestException('This link is not a Telegram setup link.');
      }

      const savedToken = encryptSecret(command.botToken);

      await this.integrationRepository.update(
        {
          _id: integration._id,
          _environmentId: payload.env,
          _organizationId: payload.org,
        },
        // A new bot token hasn't been checked, so a rejection kept for the old one no longer applies.
        { $set: { 'credentials.apiToken': savedToken }, $unset: { verificationError: '' } }
      );

      // The webhook is part of saving the bot: one change, recorded below once it all worked.
      const result = await runWithoutAuditRecording(() =>
        this.configureTelegramWebhookUsecase.execute(
          ConfigureTelegramWebhookCommand.create({
            userId: 'telegram-mobile-link',
            environmentId: payload.env,
            organizationId: payload.org,
            integrationIdentifier: integration.identifier,
          })
        )
      ).catch(async (err: unknown) => {
        await this.takeBackBotToken(integration, payload, savedToken);

        throw err;
      });

      /*
       * Opened from a link with no one signed in, so Novu isn't told who saved the bot. The webhook step stored a new
       * secret token too: it shows next to the bot token in this one row, both only as changed.
       */
      await this.auditLogService.record(payload.org, async () => {
        const saved = await this.integrationRepository.findOne(
          {
            _id: integration._id,
            _environmentId: payload.env,
            _organizationId: payload.org,
          },
          'credentials'
        );

        return {
          action: AuditActionEnum.INTEGRATION_UPDATED,
          environmentId: payload.env,
          resource: integrationResource(integration),
          source: AuditSourceEnum.DASHBOARD,
          before: {
            credentials: { apiToken: integration.credentials?.apiToken, token: integration.credentials?.token },
          },
          after: { credentials: { apiToken: savedToken, token: saved?.credentials?.token } },
        };
      });

      let deepLinkUrl: string | undefined;

      if (payload.sid) {
        try {
          const subscriberLink = await this.issueTelegramSubscriberLink.execute(
            IssueTelegramSubscriberLinkCommand.create({
              environmentId: payload.env,
              organizationId: payload.org,
              integrationIdentifier: integration.identifier,
              subscriberId: payload.sid,
            })
          );
          deepLinkUrl = subscriberLink.deepLinkUrl;
        } catch (err) {
          this.logger.warn(
            `Telegram subscriber-link issue failed for integrationId=${integration._id}, subscriberId=${payload.sid}: ${(err as Error).message}`
          );
        }
      }

      return {
        success: true,
        botUsername: result.botUsername,
        webhookUrl: result.webhookUrl,
        deepLinkUrl,
      };
    } catch (err) {
      try {
        await this.tokenService.release(command.token, claimed);
      } catch (releaseErr) {
        this.logger.error(`Telegram mobile setup token rollback failed: ${(releaseErr as Error).message}`);
      }
      this.logger.warn(`Telegram mobile setup consume failed: ${(err as Error).message}`);
      throw err;
    }
  }

  /**
   * A bot without its webhook isn't set up, so the token doesn't stay. Left in place it would read as a finished
   * setup, with a Start link that does nothing and no way back to this page. The match on `savedToken` leaves alone
   * a token that another setup saved in the meantime.
   */
  private async takeBackBotToken(
    integration: Pick<IntegrationEntity, '_id' | 'credentials' | 'verificationError'>,
    payload: TelegramMobileLinkTokenPayload,
    savedToken: string
  ): Promise<void> {
    const previousToken = integration.credentials?.apiToken;
    // Saving the new token cleared a kept rejection; the old token comes back, so its rejection does too.
    const previousError = integration.verificationError;
    const restoreToken = previousToken ? { 'credentials.apiToken': previousToken } : undefined;
    const restore = { ...restoreToken, ...(previousError ? { verificationError: previousError } : {}) };

    try {
      await this.integrationRepository.update(
        {
          _id: integration._id,
          _environmentId: payload.env,
          _organizationId: payload.org,
          'credentials.apiToken': savedToken,
        },
        {
          ...(Object.keys(restore).length ? { $set: restore } : {}),
          ...(previousToken ? {} : { $unset: { 'credentials.apiToken': '' } }),
        }
      );
    } catch (err) {
      this.logger.error(`Telegram mobile setup bot token rollback failed: ${(err as Error).message}`);
    }
  }

  private async claimToken(token: string) {
    try {
      return await this.tokenService.claim(token, 'agent');
    } catch (err) {
      if (err instanceof InvalidTelegramMobileTokenError) {
        if (err.reason === 'used') {
          throw new ConflictException({
            code: 'token_already_used',
            message: 'This setup link has already been used. Generate a new one from your dashboard.',
          });
        }

        throw new UnauthorizedException({
          code: err.reason === 'expired' ? 'token_expired' : 'token_invalid',
          message:
            err.reason === 'expired'
              ? 'This setup link has expired. Generate a new one from your dashboard.'
              : 'This setup link is invalid.',
        });
      }

      throw err;
    }
  }
}
