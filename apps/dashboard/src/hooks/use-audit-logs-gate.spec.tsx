/**
 * @vitest-environment jsdom
 */
import { ApiServiceLevelEnum } from '@novu/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryKeys } from '@/utils/query-keys';
import { type AuditLogsGate, useAuditLogsGate, useAuditLogsPlanRefusal } from './use-audit-logs-gate';

/** The plan the dashboard read last, which stays as it was after a change until it's read again, and the organization. */
const state = vi.hoisted(() => ({ plan: 'enterprise', organizationId: 'org-a' }));

// Cloud, where plans decide; the real config also asks for keys a spec doesn't have.
vi.mock('@/config', () => ({ IS_CLOUD: true, IS_SELF_HOSTED_CE: false }));
vi.mock('@/hooks/use-fetch-subscription', () => ({
  useFetchSubscription: () => ({ isLoading: false, subscription: { apiServiceLevel: state.plan } }),
}));
vi.mock('@/context/auth/hooks', () => ({
  useAuth: () => ({ currentOrganization: { _id: state.organizationId } }),
}));
vi.mock('@/hooks/use-can-read-audit-logs', () => ({
  useCanReadAuditLogs: () => ({ canRead: true, isLoaded: true }),
}));

// Every update goes through act(), so React applies it before each check.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  state.plan = ApiServiceLevelEnum.ENTERPRISE;
  state.organizationId = 'org-a';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

/** The gate and the plan refusal as a tab of the audit log holds them. */
function renderTab(queryClient = new QueryClient()) {
  const seen: { gate?: AuditLogsGate; refuse?: () => void } = {};

  function Tab() {
    const planRefusal = useAuditLogsPlanRefusal();
    seen.gate = useAuditLogsGate({ isRefusedByPlan: planRefusal.isRefused });
    seen.refuse = planRefusal.refuse;

    return null;
  }

  const draw = () =>
    act(() =>
      root?.render(
        <QueryClientProvider client={queryClient}>
          <Tab />
        </QueryClientProvider>
      )
    );
  draw();

  return { seen, draw };
}

describe('the audit log gate when the plan changes while a tab is open', () => {
  it('keeps the tab open while the plan read last includes audit logs and no read was refused', () => {
    const { seen } = renderTab();

    expect(seen.gate).toEqual({ state: 'open' });
  });

  it('shows what audit logs offer, with no plan named, once a read is refused while the plan read last is older', () => {
    const { seen } = renderTab();

    act(() => seen.refuse?.());

    // Enterprise is the plan from before the change: the card must not name it, nor fall back to Free.
    expect(seen.gate).toEqual({ state: 'upgrade' });
  });

  it('reads the plan again after a refused read, and names the plan the organization is on now', () => {
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const { seen, draw } = renderTab(queryClient);

    act(() => seen.refuse?.());
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [QueryKeys.billingSubscription] });

    state.plan = ApiServiceLevelEnum.BUSINESS;
    draw();

    expect(seen.gate).toEqual({ state: 'upgrade', apiServiceLevel: ApiServiceLevelEnum.BUSINESS });
  });

  it('keeps a refusal to the organization it came from, so another organization on Enterprise sees its log', () => {
    const { seen, draw } = renderTab();

    act(() => seen.refuse?.());
    expect(seen.gate).toEqual({ state: 'upgrade' });

    // The tab stays open while the person switches to an organization on Enterprise.
    state.organizationId = 'org-b';
    draw();
    expect(seen.gate).toEqual({ state: 'open' });

    // Back in the refused organization, its refusal holds again.
    state.organizationId = 'org-a';
    draw();
    expect(seen.gate).toEqual({ state: 'upgrade' });
  });
});
