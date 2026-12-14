import {
  type IOrganizationCopilotSettings,
  type IOrganizationDataPrivacySettings,
  resolveCopilotSettings,
  resolveDataPrivacySettings,
} from '@novu/shared';
import { CopilotSettingsDto } from './copilot-settings.dto';
import { DataPrivacySettingsDto } from './data-privacy-settings.dto';

/** The Copilot switches, plus who turned Copilot on and when while it is on in the dashboard or Slack. Never the user id. */
export function mapCopilotSettingsToDto(settings: IOrganizationCopilotSettings | null | undefined): CopilotSettingsDto {
  const switches = resolveCopilotSettings(settings);
  const isOn = switches.dashboardEnabled || switches.slackEnabled;

  if (!isOn || !settings?.enabledBy || !settings.enabledAt) {
    return switches;
  }

  return {
    ...switches,
    enabledBy: { name: settings.enabledBy.name },
    enabledAt: settings.enabledAt,
  };
}

/** The Data privacy settings with every value resolved, who saved them last and when, and whether RBAC is on. */
export function mapDataPrivacySettingsToDto(
  settings: IOrganizationDataPrivacySettings | null | undefined,
  isRbacEnabled: boolean
): DataPrivacySettingsDto {
  return {
    ...resolveDataPrivacySettings(settings),
    ...(settings?.updatedBy && { updatedBy: { _userId: settings.updatedBy._userId, name: settings.updatedBy.name } }),
    ...(settings?.updatedAt && { updatedAt: settings.updatedAt }),
    isRbacEnabled,
  };
}
