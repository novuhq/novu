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
/** What the page does with a detail's "Filter by…" and the resource's "View history". */
const onFilter = vi.fn();
const onViewHistory = vi.fn();

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  onFilter.mockClear();
  onViewHistory.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

/** Text as it shows on screen, without what only screen readers get. */
function onScreen(element: Element): string {
  const copy = element.cloneNode(true) as Element;

  for (const hidden of Array.from(copy.querySelectorAll('.sr-only'))) {
    hidden.remove();
  }

  return copy.textContent ?? '';
}

/** The drawer's text on screen after the page renders it with this. */
function render(shown: Shown): string {
  act(() => {
    root?.render(
      <MemoryRouter>
        <TooltipProvider>
          <AuditEventDrawer
            {...shown}
            onRetry={() => undefined}
            onClose={() => undefined}
            environments={[]}
            onFilter={onFilter}
            onViewHistory={onViewHistory}
          />
        </TooltipProvider>
      </MemoryRouter>
    );
  });

  return onScreen(container);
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
    const struck = Array.from(container.querySelectorAll('s'), onScreen);

    // The sentence names both, and so do the Actor and Resource rows.
    expect(struck).toEqual(['Dana Former', 'Order shipped', 'Dana Former', 'Order shipped']);
    expect(text).toContain('Dana Former (dana@example.com)');
    expect(text).not.toMatch(/\bFormer member\b|\bDeleted\b/);
    // Screen readers still hear why each is struck out.
    expect(container.textContent).toContain('Dana Former (Former member)');
    expect(container.textContent).toContain('Order shipped (Deleted)');
  });

  it('strikes out a deleted copy where the sentence names it, and leaves what it copied alone', () => {
    const duplicated: IAuditEvent = {
      ...ORDER_SHIPPED,
      action: AuditActionEnum.WORKFLOW_DUPLICATED,
      resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-copy', name: 'Welcome (Copy)', isDeleted: true },
      changes: [],
      details: { duplicatedFrom: { id: 'wf-1', name: 'Welcome' } },
    };

    const text = render({ isOpen: true, summary: duplicated, event: duplicated, isLoading: false, error: null });

    expect(text).toContain('Agent User duplicated Welcome as Welcome (Copy)');
    // The sentence and the Resource row strike out the copy; the Duplicated from row keeps what it copied.
    expect(Array.from(container.querySelectorAll('s'), onScreen)).toEqual(['Welcome (Copy)', 'Welcome (Copy)']);

    // A copy named like what it copied: the sentence still strikes out the copy, the name it ends with.
    const sameName: IAuditEvent = { ...duplicated, resource: { ...duplicated.resource, name: 'Welcome' } };
    render({ isOpen: true, summary: sameName, event: sameName, isLoading: false, error: null });
    const sentence = Array.from(container.querySelectorAll('p')).find((p) => onScreen(p).startsWith('Agent User '));
    const struckInSentence = sentence ? Array.from(sentence.querySelectorAll('s'), onScreen) : [];

    expect(struckInSentence).toEqual(['Welcome']);
    expect(sentence?.lastElementChild?.tagName).toBe('S');
  });

  it("heads the preferences even when nothing else changed, so a channel's name says what it is", () => {
    const event: IAuditEvent = {
      ...ORDER_SHIPPED,
      changes: [{ field: 'preferences.user.channels.email.enabled', before: true, after: false }],
    };

    render({ isOpen: true, summary: event, event, isLoading: false, error: null });
    const heading = Array.from(container.querySelectorAll('button[aria-expanded]')).find((button) =>
      onScreen(button).startsWith('Preferences')
    );
    const region = heading && document.getElementById(heading.getAttribute('aria-controls') ?? '');

    expect(heading?.getAttribute('aria-expanded')).toBe('true');
    expect(region && onScreen(region)).toBe('Emailtrue→false');
  });

  it('shows the first lines of the payload, and the rest once "Show N more lines" is pressed', () => {
    const shut = render({ isOpen: true, summary: ORDER_SHIPPED, event: ORDER_SHIPPED, isLoading: false, error: null });
    const button = Array.from(container.querySelectorAll('button')).find((candidate) =>
      candidate.textContent?.endsWith(' more lines')
    );

    // Five of the event's 29 lines: up to its organization.
    expect(button?.textContent).toBe('Show 24 more lines');
    expect(shut).toContain('"organizationId": "org-1"');
    expect(shut).not.toContain('"environment": {');

    act(() => button?.click());
    expect(button?.textContent).toBe('Show less');
    expect(onScreen(container)).toContain('"after": "Order shipped"');
    expect(container.querySelector('[inert]')).toBeNull();

    // Shut again, the lines it hides are out of reach.
    act(() => button?.click());
    expect(button?.textContent).toBe('Show 24 more lines');
    expect(container.querySelector('[inert]')?.textContent).toContain('"environment": {');
  });

  it("filters the log by a detail's value, and shows the resource's whole history", () => {
    const event: IAuditEvent = { ...ORDER_SHIPPED, source: AuditSourceEnum.CLI, ip: '203.0.113.42' };

    render({ isOpen: true, summary: event, event, isLoading: false, error: null });
    const press = (button: HTMLElement | null | undefined) => act(() => button?.click());
    const action = (label: string) => container.querySelector<HTMLElement>(`[aria-label="${label}"]`);

    press(action('Filter by event'));
    press(action('Filter by actor'));
    press(action('Filter by source'));
    press(action('Filter by IP'));
    press(action('Filter by scope'));
    press(action('View history'));

    // Each narrows the log by one value and keeps the other filters, as the hover cards do.
    expect(onFilter.mock.calls.map(([patch]) => patch)).toEqual([
      { actions: ['workflow.updated'] },
      { actor: 'id:user-1' },
      { sources: ['cli'] },
      { ip: '203.0.113.42' },
      { environments: ['env-1'] },
    ]);
    // A workflow's history is found by its identifier, so it covers the workflow in every environment.
    expect(onViewHistory.mock.calls).toEqual([['6b2557dca816857fe3aa8e54']]);
    // The heading names the environment as plain text: the Scope row is where it filters.
    expect(Array.from(container.querySelectorAll('button'), (button) => button.textContent)).not.toContain(
      'Development'
    );
  });
});
