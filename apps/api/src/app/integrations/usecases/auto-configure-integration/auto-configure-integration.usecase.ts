import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, ChannelFactory, GetDecryptedIntegrations, PinoLogger } from '@novu/application-generic';
import { IntegrationRepository } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import { env } from '../../../../config/env';
import { AutoConfigureIntegrationResponseDto } from '../../dtos/auto-configure-integration-response.dto';
import { assertIntegrationEnvironmentScope } from '../../utils/assert-integration-environment-scope';
import { integrationResource, integrationSecretFields } from '../../utils/integration-audit';
import { AutoConfigureIntegrationCommand } from './auto-configure-integration.command';

@Injectable()
export class AutoConfigureIntegration {
  constructor(
    private integrationRepository: IntegrationRepository,
    private channelFactory: ChannelFactory,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: AutoConfigureIntegrationCommand): Promise<AutoConfigureIntegrationResponseDto> {
    this.logger.trace('Executing Auto Configure Integration Command');

    const encryptedIntegration = await this.integrationRepository.findOne({
      _id: command.integrationId,
      _organizationId: command.organizationId,
    });

    if (!encryptedIntegration) {
      throw new NotFoundException(`Integration not found, id: ${command.integrationId}`);
    }

    assertIntegrationEnvironmentScope({
      restrictToUserEnvironment: command.restrictToUserEnvironment,
      userEnvironmentId: command.environmentId,
      integrationEnvironmentId: encryptedIntegration._environmentId,
      action: 'auto-configure',
    });

    // A copy: decrypting in place would hand the decrypted credentials to every caller through the response.
    const integration = GetDecryptedIntegrations.getDecryptedCredentials({ ...encryptedIntegration });
    const webhookUrl = `${env.API_ROOT_URL}/v2/inbound-webhooks/delivery-providers/${integration._environmentId}/${integration._id}`;

    try {
      const channelHandler = this.channelFactory.getHandler(
        integration,
        integration.channel as 'email' | 'sms' | 'chat' | 'push'
      );

      const result = await channelHandler.autoConfigureInboundWebhook({ webhookUrl });

      if (result.success && result.configurations) {
        const updatedConfigurations = {
          ...integration.configurations,
          ...result.configurations,
        };

        await this.integrationRepository.update(
          {
            _id: integration._id,
            _organizationId: integration._organizationId,
            _environmentId: integration._environmentId,
          },
          {
            $set: {
              configurations: updatedConfigurations,
            },
          }
        );

        await this.auditLogService.record(integration._organizationId, () => ({
          action: AuditActionEnum.INTEGRATION_UPDATED,
          environmentId: integration._environmentId,
          resource: integrationResource(integration),
          before: { configurations: encryptedIntegration.configurations },
          after: { configurations: updatedConfigurations },
          secretFields: integrationSecretFields(integration.providerId),
        }));

        this.logger.trace(
          {
            integrationId: command.integrationId,
            organizationId: command.organizationId,
            webhookUrl,
          },
          'Auto-configuration completed successfully'
        );

        // Decrypted: the controller removes the secrets for callers that may not see credentials.
        return {
          success: true,
          message: result.message || 'Integration auto-configured successfully',
          integration: { ...integration, configurations: updatedConfigurations },
          webhookUrl,
        };
      } else {
        this.logger.warn(
          {
            integrationId: command.integrationId,
            organizationId: command.organizationId,
            message: result.message,
          },
          'Auto-configuration failed'
        );

        return {
          success: false,
          message: result.message || 'Auto-configuration failed',
          webhookUrl,
        };
      }
    } catch (error) {
      this.logger.error(
        { err: error, integrationId: command.integrationId, organizationId: command.organizationId },
        'Error during auto-configuration'
      );

      return {
        success: false,
        message: `Auto-configuration failed: ${error.message}`,
        webhookUrl,
      };
    }
  }
}
