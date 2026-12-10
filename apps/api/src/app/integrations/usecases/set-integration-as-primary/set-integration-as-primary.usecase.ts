import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, AuditLogService, PinoLogger } from '@novu/application-generic';
import { IntegrationEntity, IntegrationRepository } from '@novu/dal';
import { AuditActionEnum, CHANNELS_WITH_PRIMARY, isAgentInboxProvider } from '@novu/shared';

import { assertIntegrationEnvironmentScope } from '../../utils/assert-integration-environment-scope';
import { integrationAuditView, integrationResource, integrationSecretFields } from '../../utils/integration-audit';
import { SetIntegrationAsPrimaryCommand } from './set-integration-as-primary.command';

@Injectable()
export class SetIntegrationAsPrimary {
  constructor(
    private integrationRepository: IntegrationRepository,
    private analyticsService: AnalyticsService,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  private async updatePrimaryFlag({ existingIntegration }: { existingIntegration: IntegrationEntity }) {
    await this.integrationRepository.update(
      {
        _organizationId: existingIntegration._organizationId,
        _environmentId: existingIntegration._environmentId,
        channel: existingIntegration.channel,
        active: true,
        primary: true,
      },
      {
        $set: {
          primary: false,
        },
      }
    );

    await this.integrationRepository.update(
      {
        _id: existingIntegration._id,
        _organizationId: existingIntegration._organizationId,
        _environmentId: existingIntegration._environmentId,
      },
      {
        $set: {
          active: true,
          primary: true,
          conditions: [],
          rules: null,
        },
      }
    );
  }

  async execute(command: SetIntegrationAsPrimaryCommand): Promise<IntegrationEntity> {
    this.logger.trace('Executing Set Integration As Primary Usecase');

    const existingIntegration = await this.integrationRepository.findOne({
      _id: command.integrationId,
      _organizationId: command.organizationId,
    });
    if (!existingIntegration) {
      throw new NotFoundException(`Integration with id ${command.integrationId} not found`);
    }

    assertIntegrationEnvironmentScope({
      restrictToUserEnvironment: command.restrictToUserEnvironment,
      userEnvironmentId: command.environmentId,
      integrationEnvironmentId: existingIntegration._environmentId,
      action: 'set as primary',
    });

    if (!existingIntegration.channel || !CHANNELS_WITH_PRIMARY.includes(existingIntegration.channel)) {
      throw new BadRequestException(`Channel ${existingIntegration.channel ?? 'unknown'} does not support primary`);
    }

    // Agent inboxes only receive mail for agents; workflows don't send through them, so they can't be primary.
    if (isAgentInboxProvider(existingIntegration.providerId)) {
      throw new BadRequestException(
        `Integration ${existingIntegration.identifier} is an agent inbox and cannot be primary`
      );
    }

    const { _organizationId, _environmentId, channel, providerId } = existingIntegration;
    if (existingIntegration.primary) {
      return existingIntegration;
    }

    this.analyticsService.track('Set Integration As Primary - [Integrations]', command.userId, {
      providerId,
      channel,
      _organizationId,
      _environmentId,
    });

    const audit = await this.auditLogService.forOrganization(_organizationId);
    // The integration that loses primary, read before the switch and only while audit logs are on.
    const previousPrimary = await audit.read(() =>
      this.integrationRepository.findOne(
        {
          _organizationId,
          _environmentId,
          channel,
          active: true,
          primary: true,
          _id: { $ne: existingIntegration._id },
        },
        ['_id', 'name']
      )
    );

    await this.updatePrimaryFlag({ existingIntegration });

    // Recorded once it's primary, so a priority update below that fails can't hide it; priorities aren't compared.
    await audit.record(async () => {
      const primaryIntegration = await this.integrationRepository.findOne({
        _id: existingIntegration._id,
        _organizationId,
        _environmentId,
      });

      return primaryIntegration
        ? {
            action: AuditActionEnum.INTEGRATION_PRIMARY_SET,
            environmentId: _environmentId,
            resource: integrationResource(primaryIntegration),
            before: integrationAuditView(existingIntegration),
            after: integrationAuditView(primaryIntegration),
            secretFields: integrationSecretFields(providerId),
            details: {
              providerId,
              channel,
              ...(previousPrimary ? { previousPrimary: { id: previousPrimary._id, name: previousPrimary.name } } : {}),
            },
          }
        : undefined;
    });

    await this.integrationRepository.recalculatePriorityForAllActive({
      _id: existingIntegration._id,
      _organizationId,
      _environmentId,
      channel,
    });

    const updatedIntegration = await this.integrationRepository.findOne({
      _id: command.integrationId,
      _organizationId,
      _environmentId,
    });
    if (!updatedIntegration) throw new NotFoundException(`Integration with id ${command.integrationId} is not found`);

    return updatedIntegration;
  }
}
