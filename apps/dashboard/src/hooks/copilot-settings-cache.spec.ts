import { describe, expect, it } from 'vitest';
import { getOptimisticCopilotSettings } from './copilot-settings-cache';

const ENABLED_BY = { name: 'Dima Grossman' };
const ENABLED_AT = '2026-11-30T12:00:00.000Z';
const ENABLED = {
  dashboardEnabled: true,
  slackEnabled: true,
  editsEnabled: true,
  enabledBy: ENABLED_BY,
  enabledAt: ENABLED_AT,
};

describe('getOptimisticCopilotSettings', () => {
  it('starts from the defaults when nothing was read yet', () => {
    expect(getOptimisticCopilotSettings(undefined, { editsEnabled: false })).toEqual({
      dashboardEnabled: false,
      slackEnabled: false,
      editsEnabled: false,
    });
  });

  it('waits for the API to turn Copilot on, since that records consent', () => {
    expect(
      getOptimisticCopilotSettings(
        { dashboardEnabled: false, slackEnabled: false, editsEnabled: true },
        { dashboardEnabled: true, slackEnabled: true }
      )
    ).toBeUndefined();
  });

  it('drops who turned Copilot on when it is turned off', () => {
    expect(getOptimisticCopilotSettings(ENABLED, { dashboardEnabled: false, slackEnabled: false })).toEqual({
      dashboardEnabled: false,
      slackEnabled: false,
      editsEnabled: true,
    });
  });

  it('keeps who turned Copilot on while it stays on', () => {
    expect(getOptimisticCopilotSettings(ENABLED, { editsEnabled: false })).toEqual({ ...ENABLED, editsEnabled: false });
  });

  it('waits for the API to turn Slack on, and keeps who turned Copilot on while Slack stays on', () => {
    expect(getOptimisticCopilotSettings(ENABLED, { slackEnabled: true })).toBeUndefined();
    expect(getOptimisticCopilotSettings(ENABLED, { dashboardEnabled: false })).toEqual({
      ...ENABLED,
      dashboardEnabled: false,
    });
  });

  it('ignores a change left undefined', () => {
    expect(getOptimisticCopilotSettings(ENABLED, { slackEnabled: undefined })).toEqual(ENABLED);
  });
});
