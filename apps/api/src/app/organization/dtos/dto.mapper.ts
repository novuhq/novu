import { type IOrganizationCopilotSettings, resolveCopilotSettings } from '@novu/shared';
import { CopilotSettingsDto } from './copilot-settings.dto';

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
