import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import { AuditActionEnum, AuditResourceTypeEnum, type CopilotSwitches, resolveCopilotSettings } from '@novu/shared';
import { CopilotSettingsDto } from '../../dtos/copilot-settings.dto';
import { mapCopilotSettingsToDto } from '../../dtos/dto.mapper';
import { UpdateCopilotSettingsCommand } from './update-copilot-settings.command';

const COPILOT_SETTING_KEYS = ['dashboardEnabled', 'slackEnabled', 'editsEnabled'] as const;
const MAX_SAVE_ATTEMPTS = 3;

@Injectable()
export class UpdateCopilotSettings {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private analyticsService: AnalyticsService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateCopilotSettingsCommand): Promise<CopilotSettingsDto> {
    const changes: Partial<CopilotSwitches> = {};
    for (const key of COPILOT_SETTING_KEYS) {
      const value = command[key];
      if (value !== undefined) {
        changes[key] = value;
      }
    }

    // Another admin's save can land between reading the switch and writing it, so each write only applies over the
    // switch it was worked out from. Otherwise it starts again from what that save stored.
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
      const saved = await this.save(command, changes);
      if (saved) {
        return saved;
      }
    }

    throw new ConflictException('The Copilot settings changed while saving. Try again.');
  }

  /** The saved settings, or undefined when the dashboard switch changed since it was read. */
  private async save(
    command: UpdateCopilotSettingsCommand,
    changes: Partial<CopilotSwitches>
  ): Promise<CopilotSettingsDto | undefined> {
    // From the primary: the switches are merged into what's stored, and the audit log shows what they replaced.
    const organization = await this.organizationRepository.findOne(
      { _id: command.organizationId },
      'name copilotSettings',
      { readPreference: 'primary' }
    );

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    if (Object.keys(changes).length === 0) {
      return mapCopilotSettingsToDto(organization.copilotSettings);
    }

    const before = resolveCopilotSettings(organization.copilotSettings);
    const after = resolveCopilotSettings({ ...organization.copilotSettings, ...changes });
    const $set: Record<string, unknown> = Object.fromEntries(
      Object.entries(changes).map(([key, value]) => [`copilotSettings.${key}`, value])
    );
    let $unset: Record<string, ''> | undefined;

    // Only the switch from off to on records who did it, so re-sending `true` keeps the admin who turned it on.
    if (!before.dashboardEnabled && after.dashboardEnabled) {
      $set['copilotSettings.enabledBy'] = {
        _userId: command.user.impersonatorId ?? command.userId,
        name: getUserName(command.user),
      };
      $set['copilotSettings.enabledAt'] = new Date();
    } else if (before.dashboardEnabled && !after.dashboardEnabled) {
      $unset = { 'copilotSettings.enabledBy': '', 'copilotSettings.enabledAt': '' };
    }

    const saved = await this.organizationRepository.findOneAndUpdate(
      {
        _id: command.organizationId,
        'copilotSettings.dashboardEnabled': before.dashboardEnabled ? true : { $ne: true },
      },
      { $set, ...($unset && { $unset }) },
      { new: true, projection: 'copilotSettings' }
    );

    if (!saved) {
      return undefined;
    }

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

    return mapCopilotSettingsToDto(saved.copilotSettings);
  }
}

/**
 * A snapshot of the member's name, so reading who turned Copilot on never needs a user lookup. Novu staff signed in as
 * the member show as Novu support, as in the audit log.
 */
function getUserName(user: UpdateCopilotSettingsCommand['user']): string {
  if (user.impersonatorId) {
    return 'Novu support';
  }

  return `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || user.email || '';
}
