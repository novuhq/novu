import { Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import {
  AuditActionEnum,
  AuditResourceTypeEnum,
  type IOrganizationCopilotSettings,
  resolveCopilotSettings,
} from '@novu/shared';
import { CopilotSettingsDto } from '../../dtos/copilot-settings.dto';
import { UpdateCopilotSettingsCommand } from './update-copilot-settings.command';

const COPILOT_SETTING_KEYS = ['dashboardEnabled', 'slackEnabled', 'editsEnabled'] as const;

@Injectable()
export class UpdateCopilotSettings {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private analyticsService: AnalyticsService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateCopilotSettingsCommand): Promise<CopilotSettingsDto> {
    // From the primary: the switches are merged into what's stored, and the audit log shows what they replaced.
    const organization = await this.organizationRepository.findOne(
      { _id: command.organizationId },
      'name copilotSettings',
      { readPreference: 'primary' }
    );

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    const changes: IOrganizationCopilotSettings = {};
    for (const key of COPILOT_SETTING_KEYS) {
      const value = command[key];
      if (value !== undefined) {
        changes[key] = value;
      }
    }

    if (Object.keys(changes).length === 0) {
      return resolveCopilotSettings(organization.copilotSettings);
    }

    const updateFields = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [`copilotSettings.${key}`, value])
    );
    await this.organizationRepository.updateOne({ _id: command.organizationId }, { $set: updateFields });

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: command.organizationId, name: organization.name },
      before: { copilot: resolveCopilotSettings(organization.copilotSettings) },
      after: { copilot: resolveCopilotSettings({ ...organization.copilotSettings, ...changes }) },
    }));

    this.analyticsService.mixpanelTrack('Copilot Settings Updated', command.userId, {
      _organization: command.organizationId,
      ...changes,
    });

    return resolveCopilotSettings({ ...organization.copilotSettings, ...changes });
  }
}
