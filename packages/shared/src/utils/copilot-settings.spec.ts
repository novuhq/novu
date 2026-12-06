import { describe, expect, it } from 'vitest';
import type { IOrganizationCopilotSettings } from '../entities/organization/organization.interface';
import { isCopilotEditorTurn, resolveCopilotSettings } from './copilot-settings';

describe('resolveCopilotSettings', () => {
  it('keeps the dashboard and Slack off and edits on for an organization that never set them', () => {
    expect(resolveCopilotSettings(undefined)).toEqual({
      dashboardEnabled: false,
      slackEnabled: false,
      editsEnabled: true,
    });
    expect(resolveCopilotSettings(null)).toEqual(resolveCopilotSettings({}));
  });

  it('keeps the switches an admin set, and only those', () => {
    expect(resolveCopilotSettings({ dashboardEnabled: true, editsEnabled: false })).toEqual({
      dashboardEnabled: true,
      slackEnabled: false,
      editsEnabled: false,
    });
  });

  it('returns only the switches, not who turned Copilot on', () => {
    const stored: IOrganizationCopilotSettings = {
      dashboardEnabled: true,
      enabledBy: { _userId: 'user-1', name: 'Ada Lovelace' },
      enabledAt: '2026-12-06T10:00:00.000Z',
    };

    expect(resolveCopilotSettings(stored)).toEqual({ dashboardEnabled: true, slackEnabled: false, editsEnabled: true });
  });
});

describe('isCopilotEditorTurn', () => {
  it('is a workflow without a page', () => {
    expect(isCopilotEditorTurn({ workflowId: 'wf-1' })).toBe(true);
  });

  it('is not a page, even one that created a workflow', () => {
    expect(isCopilotEditorTurn({ page: 'workflows', workflowId: 'wf-1' })).toBe(false);
    expect(isCopilotEditorTurn({ page: 'activity' })).toBe(false);
  });

  it('is not a turn without metadata', () => {
    expect(isCopilotEditorTurn({})).toBe(false);
  });
});
