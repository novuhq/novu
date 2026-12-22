/**
 * @vitest-environment jsdom
 */
import {
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type IAuditEvent,
} from '@novu/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/primitives/tooltip';
import { AuditEventDrawer } from './audit-event-drawer';
import { AuditLogsFilters } from './audit-logs-filters';
import { AuditLogsTable } from './audit-logs-table';

vi.mock('@/hooks/use-fetch-audit-events', () => ({
  useFetchAuditActors: () => ({ data: [], isLoading: false, isError: false, isFetching: false }),
  useFetchAuditResourceSummary: () => ({ data: undefined, isError: false }),
}));

/** The tooltips place themselves with observers jsdom doesn't have; here they only need to exist. */
class InertObserver {
  observe = () => undefined;
  unobserve = () => undefined;
  disconnect = () => undefined;
}

for (const name of ['ResizeObserver', 'IntersectionObserver'] as const) {
  if (!(name in globalThis)) {
    Object.assign(globalThis, { [name]: InertObserver });
  }
}

// Every update goes through act(), so React applies it before each check.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ORDER_SHIPPED: IAuditEvent = {
  id: '6b2557dca816857fe3aa8e54',
  action: AuditActionEnum.WORKFLOW_UPDATED,
  occurredAt: '2026-12-18T15:57:16.570Z',
  organizationId: 'org-1',
  environment: { id: 'env-1', name: 'Development' },
  actor: { type: AuditActorTypeEnum.MEMBER, id: 'user-1', name: 'Agent User' },
  source: AuditSourceEnum.DASHBOARD,
  resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', identifier: 'order-shipped', name: 'Order shipped' },
  changes: [{ field: 'name', before: 'Draft', after: 'Order shipped' }],
};

let root: Root | undefined;
let container: HTMLDivElement;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) {
    throw new Error(`no ${what}`);
  }

  return value;
}

function press(target: Element, key: string): void {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
}

describe('audit log filters by keyboard', () => {
  const { scrollIntoView } = Element.prototype;
  let scrolledTo: Element[];

  beforeEach(() => {
    scrolledTo = [];
    // jsdom has no scrollIntoView.
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolledTo.push(this);
    };
  });

  afterEach(() => {
    Element.prototype.scrollIntoView = scrollIntoView;
  });

  function renderFilter(title: string): HTMLButtonElement {
    act(() => {
      root?.render(
        <TooltipProvider>
          <AuditLogsFilters
            filters={{
              dateRange: '30d',
              from: '',
              to: '',
              environments: [],
              actor: '',
              actions: [],
              sources: [],
              resourceId: '',
              ip: '',
            }}
            onFiltersChange={() => undefined}
            onReset={() => undefined}
            showReset={false}
            environments={[]}
            occurredRange={{}}
          />
        </TooltipProvider>
      );
    });

    return required(
      [...container.querySelectorAll('button')].find((button) => button.textContent === title),
      `${title} filter`
    );
  }

  it('brings a filter that takes focus into view, as a phone shows only some of them', () => {
    const source = renderFilter('Source');

    act(() => source.focus());

    expect(scrolledTo).toEqual([source]);
  });

  it("leaves the filters where they are when focus moves into a filter's menu", () => {
    const ipAddress = renderFilter('IP address');

    act(() => ipAddress.click());

    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
    expect(scrolledTo).toEqual([]);
  });
});

describe('audit log rows by keyboard', () => {
  function renderRow(onSelect: () => void): HTMLElement {
    act(() => {
      root?.render(
        <MemoryRouter>
          <TooltipProvider>
            <AuditLogsTable
              events={[ORDER_SHIPPED]}
              environments={[]}
              isLoading={false}
              pageSize={50}
              selectedEventId={null}
              onSelect={onSelect}
              onFilter={() => undefined}
              onViewHistory={() => undefined}
            />
          </TooltipProvider>
        </MemoryRouter>
      );
    });

    return required(container.querySelector<HTMLElement>('tbody tr'), "event's row");
  }

  it('take focus and open with Enter or Space, as a click opens them', () => {
    const onSelect = vi.fn();
    const row = renderRow(onSelect);

    act(() => row.focus());
    expect(document.activeElement).toBe(row);

    press(row, 'Enter');
    press(row, ' ');
    expect(onSelect).toHaveBeenCalledTimes(2);
    expect(onSelect).toHaveBeenCalledWith(ORDER_SHIPPED);
  });

  it('leave keys pressed inside them to what they were pressed on', () => {
    const onSelect = vi.fn();
    const row = renderRow(onSelect);

    press(required(row.querySelector('td'), 'cell in the row'), 'Enter');
    expect(onSelect).not.toHaveBeenCalled();
  });
});

describe('audit event drawer focus', () => {
  function renderDrawer(isOpen: boolean, onReturnFocus: () => boolean): void {
    act(() => {
      root?.render(
        <MemoryRouter>
          <TooltipProvider>
            <AuditEventDrawer
              isOpen={isOpen}
              summary={isOpen ? ORDER_SHIPPED : undefined}
              event={isOpen ? ORDER_SHIPPED : undefined}
              isLoading={false}
              error={null}
              onRetry={() => undefined}
              onClose={() => undefined}
              environments={[]}
              onFilter={() => undefined}
              onViewHistory={() => undefined}
              onReturnFocus={onReturnFocus}
            />
          </TooltipProvider>
        </MemoryRouter>
      );
    });
  }

  it('moves focus onto its title when it opens, so Esc, Tab and screen readers start in it', () => {
    renderDrawer(true, () => true);

    const focused = required(document.activeElement, 'focused element');
    expect(focused.hasAttribute('data-drawer-focus-start')).toBe(true);
    expect(focused.textContent).toBe('Workflow updated');
  });

  it('gives focus back once it closes, such as to the row it was opened from', async () => {
    const onReturnFocus = vi.fn(() => true);
    renderDrawer(true, onReturnFocus);
    renderDrawer(false, onReturnFocus);

    // The sheet hands focus on a moment after it has left the page.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(onReturnFocus).toHaveBeenCalledTimes(1);
  });
});
