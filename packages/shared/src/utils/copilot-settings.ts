import { IOrganizationCopilotSettings } from '../entities/organization/organization.interface';

/** The organization's three Copilot switches, each resolved to on or off. */
export type CopilotSwitches = Required<
  Pick<IOrganizationCopilotSettings, 'dashboardEnabled' | 'slackEnabled' | 'editsEnabled'>
>;

/**
 * The organization's Copilot switches. Copilot is opt-in: the dashboard and Slack stay off until an admin turns them
 * on, together. Slack follows the dashboard when only the dashboard was saved, as the separate switches once did.
 * Edits are on unless an admin turned them off, since off makes even the workflow editor Copilot read-only.
 */
export function resolveCopilotSettings(settings: Partial<CopilotSwitches> | null | undefined): CopilotSwitches {
  return {
    dashboardEnabled: settings?.dashboardEnabled ?? false,
    slackEnabled: settings?.slackEnabled ?? settings?.dashboardEnabled ?? false,
    editsEnabled: settings?.editsEnabled ?? true,
  };
}

/**
 * Whether a web-chat turn comes from the workflow editor: it names a workflow and no page. While the dashboard switch
 * is off, the editor's empty Copilot says so, as members used its previous Copilot without turning anything on.
 */
export function isCopilotEditorTurn(metadata: { page?: string; workflowId?: string }): boolean {
  return !!metadata.workflowId && !metadata.page;
}
