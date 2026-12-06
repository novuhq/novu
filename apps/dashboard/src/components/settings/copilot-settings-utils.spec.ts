import { describe, expect, it } from 'vitest';
import {
  COPILOT_SETTINGS_ANCHOR,
  formatCopilotEnabledBy,
  getCopilotConsentCopy,
  getCopilotOrganizationName,
  getCopilotToastCopy,
} from './copilot-settings-utils';

const ENABLED_AT = '2026-11-30T12:00:00.000Z';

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

describe('getCopilotConsentCopy', () => {
  it('names the organization in the title, the lead and the footer', () => {
    const copy = getCopilotConsentCopy('Acme');

    expect(copy.title).toBe('Allow Copilot to use Acme’s data');
    expect(copy.lead).toBe(
      'Copilot needs your approval to process Acme’s data, including subscribers’ personal data, with AWS Bedrock.'
    );
    expect(copy.approver).toBe('Approving as an Admin for all of Acme');
    expect(copy.confirm).toBe('Allow for Acme');
  });
});

describe('getCopilotToastCopy', () => {
  it('confirms Copilot is on', () => {
    expect(getCopilotToastCopy('enabled', 'Acme')).toEqual({
      title: 'Copilot enabled for Acme',
      body: 'Everyone can now ask about runs, workflows and subscribers.',
    });
  });

  it('says what still works once Copilot is off', () => {
    expect(getCopilotToastCopy('turned-off', 'Acme')).toEqual({
      title: 'Copilot turned off for Acme',
      body: 'It now only helps in the workflow editor.',
    });
  });
});

describe('formatCopilotEnabledBy', () => {
  it('names who turned Copilot on and when', () => {
    expect(
      formatCopilotEnabledBy({ dashboardEnabled: true, enabledBy: { name: 'Dima Grossman' }, enabledAt: ENABLED_AT })
    ).toBe('Enabled by Dima Grossman on Nov 30, 2026');
  });

  it('says nothing while Copilot is off', () => {
    expect(
      formatCopilotEnabledBy({ dashboardEnabled: false, enabledBy: { name: 'Dima Grossman' }, enabledAt: ENABLED_AT })
    ).toBeUndefined();
  });

  it('says nothing when it was never recorded', () => {
    expect(formatCopilotEnabledBy({ dashboardEnabled: true })).toBeUndefined();
    expect(formatCopilotEnabledBy(undefined)).toBeUndefined();
  });

  it('leaves out the half that is missing or unreadable', () => {
    expect(formatCopilotEnabledBy({ dashboardEnabled: true, enabledBy: { name: 'Dima Grossman' } })).toBe(
      'Enabled by Dima Grossman'
    );
    expect(
      formatCopilotEnabledBy({ dashboardEnabled: true, enabledBy: { name: 'Dima Grossman' }, enabledAt: 'not a date' })
    ).toBe('Enabled by Dima Grossman');
    expect(formatCopilotEnabledBy({ dashboardEnabled: true, enabledBy: { name: ' ' }, enabledAt: ENABLED_AT })).toBe(
      'Enabled on Nov 30, 2026'
    );
  });
});
