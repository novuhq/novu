/**
 * @vitest-environment jsdom
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EnvironmentWebhooksLink } from '@/components/audit-logs/audit-webhooks';
import { canPointToAuditWebhooks } from './audit-webhooks-links';
import { AuditWebhooksPointer } from './audit-webhooks-pointer';

const state = vi.hoisted(() => ({
  flags: {} as Record<string, boolean>,
  gate: 'open' as string,
  slug: 'development' as string | undefined,
}));

vi.mock('@/hooks/use-feature-flag', () => ({
  useFeatureFlag: (key: string, defaultValue = false) => state.flags[key] ?? defaultValue,
}));
vi.mock('@/hooks/use-audit-logs-gate', () => ({ useAuditLogsGate: () => ({ state: state.gate }) }));
vi.mock('@/context/environment/hooks', () => ({
  useEnvironment: () => ({ currentEnvironment: state.slug ? { _id: 'env_1', slug: state.slug } : undefined }),
}));

function render(node: React.ReactNode): string {
  return renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
}

describe('Links between the Webhooks page and audit log webhooks', () => {
  beforeEach(() => {
    state.flags = { IS_AUDIT_LOGS_ENABLED: true, IS_WEBHOOKS_MANAGEMENT_ENABLED: true };
    state.gate = 'open';
    state.slug = 'development';
  });

  it('points owners and admins on the Webhooks page to audit log webhooks, for the whole organization', () => {
    const html = render(<AuditWebhooksPointer />);

    expect(html).toContain('Need a record of who changed what in your organization?');
    expect(html).toContain('href="/env/development/activity/audit-logs/webhooks"');
  });

  it('shows no pointer while the flag is off, or to anyone the Audit logs tab would not open for', () => {
    state.flags.IS_AUDIT_LOGS_ENABLED = false;
    expect(render(<AuditWebhooksPointer />)).toBe('');

    state.flags.IS_AUDIT_LOGS_ENABLED = true;
    for (const gate of ['loading', 'community', 'upgrade', 'no-access']) {
      state.gate = gate;
      expect(render(<AuditWebhooksPointer />), gate).toBe('');
    }
  });

  it('points nowhere on a self-hosted install, which has no audit webhooks', () => {
    expect(canPointToAuditWebhooks({ isSelfHosted: true, isAuditLogsEnabled: true, gate: 'open' })).toBe(false);
    expect(canPointToAuditWebhooks({ isSelfHosted: false, isAuditLogsEnabled: true, gate: 'open' })).toBe(true);
  });

  it("links audit log webhooks back to the environment's Webhooks page, where the dashboard has one", () => {
    expect(render(<EnvironmentWebhooksLink />)).toContain('href="/env/development/webhooks/endpoints"');

    state.flags.IS_WEBHOOKS_MANAGEMENT_ENABLED = false;
    expect(render(<EnvironmentWebhooksLink />)).toBe('environment webhooks');
  });
});
