import { describe, expect, it } from 'vitest';
import {
  COPILOT_SETTINGS_ANCHOR,
  formatCopilotEnabledBy,
  getCopilotOrganizationName,
  getCopilotSwitchChange,
} from './copilot-settings-utils';

const ENABLED_AT = '2026-11-30T12:00:00.000Z';

describe('getCopilotSwitchChange', () => {
  it('changes only the switch turned on or off, so the dashboard and Slack stay apart', () => {
    expect(getCopilotSwitchChange('dashboard', true)).toEqual({ dashboardEnabled: true });
    expect(getCopilotSwitchChange('slack', false)).toEqual({ slackEnabled: false });
  });
});

describe('COPILOT_SETTINGS_ANCHOR', () => {
  it('is not a Clerk route, so the organization profile keeps its general page', () => {
    expect(COPILOT_SETTINGS_ANCHOR.startsWith('/')).toBe(false);
  });
});

describe('getCopilotOrganizationName', () => {
  it('uses the trimmed name', () => {
    expect(getCopilotOrganizationName('  Acme ')).toBe('Acme');
  });

  it('falls back when the organization has no name', () => {
    expect(getCopilotOrganizationName(undefined)).toBe('your organization');
    expect(getCopilotOrganizationName('   ')).toBe('your organization');
  });
});

describe('formatCopilotEnabledBy', () => {
  it('names who turned Copilot on and when', () => {
    expect(formatCopilotEnabledBy({ enabledBy: { name: 'Dima Grossman' }, enabledAt: ENABLED_AT })).toBe(
      'Enabled by Dima Grossman on Nov 30, 2026'
    );
  });

  it('says nothing when it was never recorded', () => {
    expect(formatCopilotEnabledBy({})).toBeUndefined();
    expect(formatCopilotEnabledBy(undefined)).toBeUndefined();
  });

  it('gives only the date when the admin has no name', () => {
    expect(formatCopilotEnabledBy({ enabledBy: { name: ' ' }, enabledAt: ENABLED_AT })).toBe('Enabled on Nov 30, 2026');
  });
});
