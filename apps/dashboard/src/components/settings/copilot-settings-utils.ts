import type { CopilotSettings } from '@/api/organization';
import { formatShortDate } from '@/utils/format-date';

/**
 * The id of the Novu Copilot section in Organization settings. Link to it with
 * `${ROUTES.SETTINGS_ORGANIZATION}#${COPILOT_SETTINGS_ANCHOR}`. Clerk's organization profile routes on hashes that
 * start with `#/`, so this one must not.
 */
export const COPILOT_SETTINGS_ANCHOR = 'copilot-settings';

export function getCopilotOrganizationName(name: string | null | undefined): string {
  return name?.trim() || 'your organization';
}

/** Where an admin turns Copilot on or off, each with its own switch. */
export type CopilotSwitch = 'dashboard' | 'slack';

/** The change that turns `copilotSwitch` on or off. */
export function getCopilotSwitchChange(
  copilotSwitch: CopilotSwitch,
  isEnabled: boolean
): Pick<CopilotSettings, 'dashboardEnabled'> | Pick<CopilotSettings, 'slackEnabled'> {
  return copilotSwitch === 'slack' ? { slackEnabled: isEnabled } : { dashboardEnabled: isEnabled };
}

/**
 * "Enabled by Dima Grossman on Nov 30, 2026". The API sends who and when together, only while Copilot is on, and
 * stores an empty name for a user with neither a name nor an email.
 */
export function formatCopilotEnabledBy(
  settings: Pick<CopilotSettings, 'enabledBy' | 'enabledAt'> | undefined
): string | undefined {
  if (!settings?.enabledBy || !settings.enabledAt) {
    return undefined;
  }

  const date = formatShortDate(settings.enabledAt);
  const name = settings.enabledBy.name.trim();

  return name ? `Enabled by ${name} on ${date}` : `Enabled on ${date}`;
}
