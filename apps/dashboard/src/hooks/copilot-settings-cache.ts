import { type CopilotSwitches, resolveCopilotSettings } from '@novu/shared';
import type { CopilotSettings, CopilotSettingsChanges } from '@/api/organization';

/** The three switches, each resolved to on or off. Takes the API's reply, whose `enabledBy` carries only a name. */
export function resolveCopilotSwitches(settings: Partial<CopilotSwitches> | null | undefined): CopilotSwitches {
  return resolveCopilotSettings(settings);
}

/**
 * The settings to show while a save is in flight. Turning the dashboard switch off drops who turned it on. Turning it
 * on leaves that to the read after the save, since only the API knows who and when.
 */
export function applyCopilotSettingsChanges(
  previous: CopilotSettings | undefined,
  changes: CopilotSettingsChanges
): CopilotSettings {
  const switches = resolveCopilotSwitches(previous);
  const next: CopilotSettings = {
    dashboardEnabled: changes.dashboardEnabled ?? switches.dashboardEnabled,
    slackEnabled: changes.slackEnabled ?? switches.slackEnabled,
    editsEnabled: changes.editsEnabled ?? switches.editsEnabled,
  };

  if (!switches.dashboardEnabled || !next.dashboardEnabled) {
    return next;
  }

  const { enabledBy, enabledAt } = previous ?? {};

  return { ...next, ...(enabledBy && { enabledBy }), ...(enabledAt && { enabledAt }) };
}
