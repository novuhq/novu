import { Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import {
  AuditActionEnum,
  AuditResourceTypeEnum,
  type CopilotSwitches,
  type IOrganizationCopilotSettings,
  resolveCopilotSettings,
} from '@novu/shared';
import { CopilotSettingsDto } from '../../dtos/copilot-settings.dto';
import { mapCopilotSettingsToDto } from '../../dtos/dto.mapper';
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

    const changes: Partial<CopilotSwitches> = {};
    for (const key of COPILOT_SETTING_KEYS) {
      const value = command[key];
      if (value !== undefined) {
        changes[key] = value;
      }
    }

    if (Object.keys(changes).length === 0) {
      return mapCopilotSettingsToDto(organization.copilotSettings);
    }

    const before = resolveCopilotSettings(organization.copilotSettings);
    const updated: IOrganizationCopilotSettings = { ...organization.copilotSettings, ...changes };
    const after = resolveCopilotSettings(updated);
    const $set: Record<string, unknown> = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [`copilotSettings.${key}`, value])
    );

    const $unset: Record<string, ''> = {};

    // Only the switch from off to on records who did it, so re-sending `true` keeps the admin who turned it on.
    if (!before.dashboardEnabled && after.dashboardEnabled) {
      const enabledBy = { _userId: command.userId, name: this.getUserName(command.user) };
      const enabledAt = new Date();
      $set['copilotSettings.enabledBy'] = enabledBy;
      $set['copilotSettings.enabledAt'] = enabledAt;
      updated.enabledBy = enabledBy;
      updated.enabledAt = enabledAt.toISOString();
    } else if (before.dashboardEnabled && !after.dashboardEnabled) {
      $unset['copilotSettings.enabledBy'] = '';
      $unset['copilotSettings.enabledAt'] = '';
      delete updated.enabledBy;
      delete updated.enabledAt;
    }

    await this.organizationRepository.updateOne(
      { _id: command.organizationId },
      Object.keys($unset).length > 0 ? { $set, $unset } : { $set }
    );

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: command.organizationId, name: organization.name },
      before: { copilot: before },
      after: { copilot: after },
    }));

    this.analyticsService.mixpanelTrack('Copilot Settings Updated', command.userId, {
      _organization: command.organizationId,
      ...changes,
    });

    return mapCopilotSettingsToDto(updated);
  }

  /** A snapshot of the member's name, so reading who turned Copilot on never needs a user lookup. */
  private getUserName(user: UpdateCopilotSettingsCommand['user']): string {
    return `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || user.email || '';
  }
}
