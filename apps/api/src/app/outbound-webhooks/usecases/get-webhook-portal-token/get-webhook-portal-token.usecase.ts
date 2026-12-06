import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  AuditLogService,
  CacheService,
  ENVIRONMENT_WEBHOOKS_SVIX_FEATURE_FLAG,
  LogDecorator,
  PinoLogger,
  SvixClient,
  WebhookEndpointStates,
} from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { GetWebhookPortalTokenResponseDto } from '../../dtos/get-webhook-portal-token-response.dto';
import { GetWebhookPortalTokenCommand } from './get-webhook-portal-token.command';

@Injectable()
export class GetWebhookPortalTokenUsecase {
  constructor(
    private environmentRepository: EnvironmentRepository,
    @Inject('SVIX_CLIENT') private svix: SvixClient,
    private auditLogService: AuditLogService,
    private cacheService: CacheService,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @LogDecorator()
  async execute(command: GetWebhookPortalTokenCommand): Promise<GetWebhookPortalTokenResponseDto> {
    if (!this.svix) {
      throw new BadRequestException('Webhook system is not enabled');
    }

    const environment = await this.environmentRepository.findOne({
      _id: command.environmentId,
      _organizationId: command.organizationId,
    });

    if (!environment) {
      throw new NotFoundException(
        `Environment not found for id ${command.environmentId} and organization ${command.organizationId}`
      );
    }

    if (!environment.webhookAppId) {
      throw new NotFoundException(`Portal not found for environment ${command.environmentId}`);
    }

    try {
      const svixResponse = await this.svix.authentication.appPortalAccess(environment.webhookAppId, {
        featureFlags: [ENVIRONMENT_WEBHOOKS_SVIX_FEATURE_FLAG],
      });

      await this.rememberEndpoints(command.organizationId, environment.webhookAppId);

      return {
        url: svixResponse.url,
        token: svixResponse.token,
        appId: environment.webhookAppId,
      };
    } catch (error) {
      if (error.code === 404) {
        throw new NotFoundException(`Portal not found for environment ${command.environmentId}`);
      }

      throw new BadRequestException(`Failed to generate webhook portal token: ${error?.message}`);
    }
  }

  /**
   * The audit log tells which change Svix reports about an endpoint by comparing it with what it last saw, so the
   * environment's endpoints are remembered as the portal opens, before anyone changes them there. Only while audit
   * logs are on for the organization; it never fails opening the portal.
   */
  private async rememberEndpoints(organizationId: string, appId: string): Promise<void> {
    const audit = await this.auditLogService.forOrganization(organizationId);

    if (!audit.isRecording || !this.svix) {
      return;
    }

    try {
      await new WebhookEndpointStates(this.svix, this.cacheService).rememberApp(appId);
    } catch (error) {
      this.logger.warn(
        { err: error, organizationId, appId },
        'Could not remember the webhook endpoints for the audit log'
      );
    }
  }
}
