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

    // Another admin's save can land between reading the switches and writing them, so each write only applies while
    // Copilot is still on, or still off, and Slack still unsaved when the write pins it, as it was worked out from.
    // Otherwise it starts again from what that save stored.
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
      const saved = await this.save(command, changes);
      if (saved) {
        return saved;
      }
    }

    throw new ConflictException('The Copilot settings changed while saving. Try again.');
  }

  /** The saved settings, or undefined when Copilot was turned on or off since it was read. */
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
    // Slack reads as the dashboard switch until it is saved itself (`resolveCopilotSettings`), so the first save of the
    // dashboard switch keeps Slack as it reads: from then on, each changes only on its own.
    const pinsSlack =
      changes.dashboardEnabled !== undefined &&
      changes.slackEnabled === undefined &&
      organization.copilotSettings?.slackEnabled === undefined;
    const writes: Partial<CopilotSwitches> = pinsSlack ? { ...changes, slackEnabled: before.slackEnabled } : changes;
    const after = resolveCopilotSettings({ ...organization.copilotSettings, ...writes });
    const $set: Record<string, unknown> = Object.fromEntries(
      Object.entries(writes).map(([key, value]) => [`copilotSettings.${key}`, value])
    );
    let $unset: Record<string, ''> | undefined;

    // The consent covers Copilot anywhere: turning it on in the dashboard or in Slack while it is off everywhere records
    // who did it, so re-sending `true`, or turning on the other one, keeps the admin who turned it on.
    const wasOn = isCopilotOn(before);
    const isOn = isCopilotOn(after);
    if (!wasOn && isOn) {
      $set['copilotSettings.enabledBy'] = {
        _userId: command.user.impersonatorId ?? command.userId,
        name: getUserName(command.user),
      };
      $set['copilotSettings.enabledAt'] = new Date();
    } else if (wasOn && !isOn) {
      $unset = { 'copilotSettings.enabledBy': '', 'copilotSettings.enabledAt': '' };
    }

    // Copilot reads as on somewhere exactly when either stored switch is true: Slack never saved reads as the dashboard.
    const storedOn = [{ 'copilotSettings.dashboardEnabled': true }, { 'copilotSettings.slackEnabled': true }];
    const saved = await this.organizationRepository.findOneAndUpdate(
      {
        _id: command.organizationId,
        ...(wasOn
          ? { $or: storedOn }
          : { 'copilotSettings.dashboardEnabled': { $ne: true }, 'copilotSettings.slackEnabled': { $ne: true } }),
        // Replaces the "off" check on Slack above, which an unsaved Slack always passes.
        ...(pinsSlack && { 'copilotSettings.slackEnabled': { $exists: false } }),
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

/** Copilot is on for the organization while it is on in the dashboard or in Slack. */
function isCopilotOn(settings: CopilotSwitches): boolean {
  return settings.dashboardEnabled || settings.slackEnabled;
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
