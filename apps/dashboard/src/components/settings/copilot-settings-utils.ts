import type { CopilotSettings } from '@/api/organization';
import { formatShortDate } from '@/utils/format-date';

/**
 * The id of the Novu Copilot section in Organization settings. Link to it with
 * `${ROUTES.SETTINGS_ORGANIZATION}#${COPILOT_SETTINGS_ANCHOR}`. Clerk's organization profile routes on hashes that
 * start with `#/`, so this one must not.
 */
export const COPILOT_SETTINGS_ANCHOR = 'copilot-settings';

const FALLBACK_ORGANIZATION_NAME = 'your organization';

export function getCopilotOrganizationName(name: string | null | undefined): string {
  return name?.trim() || FALLBACK_ORGANIZATION_NAME;
}

function possessive(organizationName: string): string {
  return `${organizationName}’s`;
}

export type CopilotConsentCopy = {
  title: string;
  lead: string;
  approver: string;
  confirm: string;
};

export function getCopilotConsentCopy(organizationName: string): CopilotConsentCopy {
  return {
    title: `Allow Copilot to use ${possessive(organizationName)} data`,
    lead: `Copilot needs your approval to process ${possessive(organizationName)} data, including subscribers’ personal data, with AWS Bedrock.`,
    approver: `Approving as an Admin for all of ${organizationName}`,
    confirm: `Allow for ${organizationName}`,
  };
}

export type CopilotToastKind = 'enabled' | 'turned-off';

export function getCopilotToastCopy(kind: CopilotToastKind, organizationName: string): { title: string; body: string } {
  switch (kind) {
    case 'enabled':
      return {
        title: `Copilot enabled for ${organizationName}`,
        body: 'Everyone can now ask about runs, workflows and subscribers.',
      };
    case 'turned-off':
      return {
        title: `Copilot turned off for ${organizationName}`,
        body: 'It now only helps in the workflow editor.',
      };
    default: {
      const unhandled: never = kind;

      return unhandled;
    }
  }
}

function formatEnabledAt(enabledAt: string | undefined): string | undefined {
  if (!enabledAt) {
    return undefined;
  }

  const date = new Date(enabledAt);

  return Number.isNaN(date.getTime()) ? undefined : formatShortDate(date);
}

/** "Enabled by Dima Grossman on Nov 30, 2026", while Copilot is on and the API recorded who turned it on. */
export function formatCopilotEnabledBy(
  settings: Pick<CopilotSettings, 'dashboardEnabled' | 'enabledBy' | 'enabledAt'> | undefined
): string | undefined {
  if (!settings?.dashboardEnabled) {
    return undefined;
  }

  const name = settings.enabledBy?.name?.trim();
  const date = formatEnabledAt(settings.enabledAt);

  if (name && date) {
    return `Enabled by ${name} on ${date}`;
  }

  if (name) {
    return `Enabled by ${name}`;
  }

  return date ? `Enabled on ${date}` : undefined;
}
