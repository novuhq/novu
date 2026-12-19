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
import { act, type ComponentProps, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/primitives/tooltip';
import { AuditEventDrawer } from './audit-event-drawer';

vi.mock('@/hooks/use-fetch-audit-events', () => ({
  useFetchAuditResourceSummary: () => ({ data: undefined, isError: false }),
}));

// The sheet as it is while it slides out: still on the page, whatever `open` says. jsdom runs no animations, so the
// real sheet would leave at once and its closing frames couldn't be looked at.
vi.mock('@/components/primitives/sheet', () => ({
  NonModalSheet: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  SheetTitle: ({ children }: { children: ReactNode }) => <h2>{children}</h2>,
  SheetDescription: ({ children }: { children: ReactNode }) => <p>{children}</p>,
}));

// Every update goes through act(), so React applies it before each check.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function workflowUpdated(id: string, name: string): IAuditEvent {
  return {
    id,
    action: AuditActionEnum.WORKFLOW_UPDATED,
    occurredAt: '2026-12-18T15:57:16.570Z',
    organizationId: 'org-1',
    environment: { id: 'env-1', name: 'Development' },
    actor: { type: AuditActorTypeEnum.MEMBER, id: 'user-1', name: 'Agent User' },
    source: AuditSourceEnum.DASHBOARD,
    resource: { type: AuditResourceTypeEnum.WORKFLOW, id: `wf-${id}`, identifier: id, name },
    changes: [{ field: 'name', before: 'Draft', after: name }],
  };
}

const ORDER_SHIPPED = workflowUpdated('6b2557dca816857fe3aa8e54', 'Order shipped');
const TRIAL_ENDING = workflowUpdated('6b2557dfa816857fe3aa8ea7', 'Trial ending soon');

type Shown = Pick<ComponentProps<typeof AuditEventDrawer>, 'isOpen' | 'summary' | 'event' | 'isLoading' | 'error'>;

/** What the page passes once it has let go of the event, as it does when the drawer closes. */
const LET_GO: Shown = { isOpen: false, summary: undefined, event: undefined, isLoading: false, error: null };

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

/** The drawer's text after the page renders it with this. */
function render(shown: Shown): string {
  act(() => {
    root?.render(
      <MemoryRouter>
        <TooltipProvider>
          <AuditEventDrawer {...shown} onRetry={() => undefined} onClose={() => undefined} environments={[]} />
        </TooltipProvider>
      </MemoryRouter>
    );
  });

  return container.textContent ?? '';
}

describe('Audit event drawer', () => {
  it('keeps showing its event while it slides out, after the page has let go of it', () => {
    render({ isOpen: true, summary: ORDER_SHIPPED, event: ORDER_SHIPPED, isLoading: false, error: null });

    const closing = render(LET_GO);

    expect(closing).toContain('Order shipped');
    expect(closing).toContain('Workflow updated');
    expect(closing).not.toContain('Event not found');
  });

  it('shows the event it is opened on next, not the one it kept', () => {
    render({ isOpen: true, summary: ORDER_SHIPPED, event: ORDER_SHIPPED, isLoading: false, error: null });
    render(LET_GO);

    const reopened = render({
      isOpen: true,
      summary: TRIAL_ENDING,
      event: TRIAL_ENDING,
      isLoading: false,
      error: null,
    });

    expect(reopened).toContain('Trial ending soon');
    expect(reopened).not.toContain('Order shipped');
  });

  it('still says an event is not found when it is opened on one the log does not have', () => {
    const text = render({ isOpen: true, summary: undefined, event: undefined, isLoading: false, error: null });

    expect(text).toContain('Event not found');
  });

  it('strikes out a person who left and a resource that is gone, with no tags by them', () => {
    const event: IAuditEvent = {
      ...ORDER_SHIPPED,
      actor: {
        type: AuditActorTypeEnum.MEMBER,
        id: 'user-2',
        name: 'Dana Former',
        email: 'dana@example.com',
        isFormerMember: true,
      },
      resource: { ...ORDER_SHIPPED.resource, isDeleted: true },
    };

    const text = render({ isOpen: true, summary: event, event, isLoading: false, error: null });
    const struck = Array.from(container.querySelectorAll('s'), (element) => element.textContent);

    // The sentence names both, and so do the Actor and Resource rows.
    expect(struck).toEqual(['Dana Former', 'Order shipped', 'Dana Former', 'Order shipped']);
    expect(text).toContain('Dana Former (dana@example.com)');
    expect(text).not.toMatch(/\bFormer member\b|\bDeleted\b/);
  });
});
