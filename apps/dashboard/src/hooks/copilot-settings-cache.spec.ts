import { describe, expect, it } from 'vitest';
import { applyCopilotSettingsChanges } from './copilot-settings-cache';

const ENABLED_BY = { name: 'Dima Grossman' };
const ENABLED_AT = '2026-11-30T12:00:00.000Z';

describe('applyCopilotSettingsChanges', () => {
  it('starts from the defaults when nothing was read yet', () => {
    expect(applyCopilotSettingsChanges(undefined, { editsEnabled: false })).toEqual({
      dashboardEnabled: false,
      slackEnabled: false,
      editsEnabled: false,
    });
  });

  it('turns the dashboard and Slack on without guessing who did it', () => {
    expect(
      applyCopilotSettingsChanges(
        { dashboardEnabled: false, slackEnabled: false, editsEnabled: true },
        { dashboardEnabled: true, slackEnabled: true }
      )
    ).toEqual({ dashboardEnabled: true, slackEnabled: true, editsEnabled: true });
  });

  it('drops who turned Copilot on when it is turned off', () => {
    expect(
      applyCopilotSettingsChanges(
        {
          dashboardEnabled: true,
          slackEnabled: true,
          editsEnabled: true,
          enabledBy: ENABLED_BY,
          enabledAt: ENABLED_AT,
        },
        { dashboardEnabled: false, slackEnabled: false }
      )
    ).toEqual({ dashboardEnabled: false, slackEnabled: false, editsEnabled: true });
  });

  it('keeps who turned Copilot on while it stays on', () => {
    expect(
      applyCopilotSettingsChanges(
        {
          dashboardEnabled: true,
          slackEnabled: true,
          editsEnabled: true,
          enabledBy: ENABLED_BY,
          enabledAt: ENABLED_AT,
        },
        { editsEnabled: false }
      )
    ).toEqual({
      dashboardEnabled: true,
      slackEnabled: true,
      editsEnabled: false,
      enabledBy: ENABLED_BY,
      enabledAt: ENABLED_AT,
    });
  });

  it('ignores a change left undefined', () => {
    expect(
      applyCopilotSettingsChanges(
        { dashboardEnabled: true, slackEnabled: true, editsEnabled: true },
        { dashboardEnabled: undefined }
      )
    ).toEqual({ dashboardEnabled: true, slackEnabled: true, editsEnabled: true });
  });
});
