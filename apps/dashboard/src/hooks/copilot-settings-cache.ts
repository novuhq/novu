import { resolveCopilotSettings } from '@novu/shared';
import type { CopilotSettings, CopilotSettingsChanges } from '@/api/organization';

/**
 * The settings to show while a save is in flight, or `undefined` to wait for the API. Turning Copilot on records an
 * admin's consent, so it shows only once the API confirms it. Turning it off drops who turned it on.
 */
export function getOptimisticCopilotSettings(
  previous: CopilotSettings | undefined,
  changes: CopilotSettingsChanges
): CopilotSettings | undefined {
  if (changes.dashboardEnabled) {
    return undefined;
  }

  const switches = resolveCopilotSettings(previous);
  const next: CopilotSettings = {
    dashboardEnabled: changes.dashboardEnabled ?? switches.dashboardEnabled,
    slackEnabled: changes.slackEnabled ?? switches.slackEnabled,
    editsEnabled: changes.editsEnabled ?? switches.editsEnabled,
  };

  return next.dashboardEnabled ? { ...previous, ...next } : next;
}
