import { describe, expect, it } from 'vitest';
import { portalStateOf } from './audit-webhooks-state';

const token = { appId: 'o-org-1-audit', token: 'portal-token', url: 'https://app.svix.com/login#key=abc' };

/** An error as the API client throws it for an answer with `status`. */
function answered(status: number, message = 'Failed') {
  return { error: Object.assign(new Error(message), { status }) };
}

describe('audit webhooks page state', () => {
  it('opens the portal once it has a token, and waits while it asks', () => {
    expect(portalStateOf({ data: token, error: null })).toBe('portal');
    expect(portalStateOf({ error: null })).toBe('loading');
  });

  it('offers setup before the organization has an audit app', () => {
    expect(portalStateOf(answered(404, 'Audit webhooks are not set up for this organization.'))).toBe('set-up');
  });

  it('shows the gate screens, with no Try again, for the plan, the role and a deployment without webhooks', () => {
    expect(portalStateOf(answered(402, 'Audit logs are part of the Enterprise plan.'))).toBe('upgrade');
    expect(portalStateOf(answered(403, 'Insufficient permissions'))).toBe('no-access');
    expect(portalStateOf(answered(400, 'Audit webhooks are not available on this deployment.'))).toBe('unavailable');
  });

  it('keeps Try again for failures worth retrying', () => {
    expect(portalStateOf(answered(500, 'Internal server error'))).toBe('error');
    expect(portalStateOf(answered(400, 'The audit webhook portal could not be opened. Please try again.'))).toBe(
      'error'
    );
    expect(portalStateOf({ error: new Error('Fetch error: Failed to fetch') })).toBe('error');
  });
});
