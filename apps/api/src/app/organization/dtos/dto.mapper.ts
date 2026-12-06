import { type IOrganizationCopilotSettings, resolveCopilotSettings } from '@novu/shared';
import { CopilotSettingsDto } from './copilot-settings.dto';

/** The Copilot switches, plus who turned Copilot on and when while the dashboard switch is on. Never the user id. */
export function mapCopilotSettingsToDto(settings: IOrganizationCopilotSettings | null | undefined): CopilotSettingsDto {
  const switches = resolveCopilotSettings(settings);

  if (!switches.dashboardEnabled || !settings?.enabledBy || !settings.enabledAt) {
    return switches;
  }

  return {
    ...switches,
    enabledBy: { name: settings.enabledBy.name },
    // Stored as a Date; the shared type describes it as it reaches the client.
    enabledAt: new Date(settings.enabledAt).toISOString(),
  };
}
