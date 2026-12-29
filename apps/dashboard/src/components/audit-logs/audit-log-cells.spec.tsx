/**
 * @vitest-environment jsdom
 */
import { AuditActorTypeEnum, AuditResourceTypeEnum, AuditSourceEnum, type IAuditEvent } from '@novu/shared';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { TooltipProvider } from '@/components/primitives/tooltip';
import { ActorCell, ResourceCell } from './audit-log-cells';

/** The tooltip places itself with observers jsdom doesn't have; here they only need to exist. */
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

const DELETED_WORKFLOW: IAuditEvent['resource'] = {
  type: AuditResourceTypeEnum.WORKFLOW,
  id: 'wf-1',
  name: 'Welcome',
  isDeleted: true,
};

const FORMER_MEMBER_ACTED: Pick<IAuditEvent, 'actor' | 'source'> = {
  actor: { type: AuditActorTypeEnum.MEMBER, id: 'user-1', name: 'Arthur Taylor', isFormerMember: true },
  source: AuditSourceEnum.CLI,
};

function markup(cell: ReactNode): string {
  return renderToStaticMarkup(<TooltipProvider>{cell}</TooltipProvider>);
}

/** The cell's markup as it shows on screen, without the text only screen readers get. */
function onScreen(cell: ReactNode): string {
  return markup(cell).replace(/<span class="sr-only">[^<]*<\/span>/g, '');
}

/** What the cell says once the pointer moves over its struck-out name, or the keyboard reaches it. */
async function said(cell: ReactNode, how: 'hover' | 'focus' = 'hover'): Promise<string | null | undefined> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => root.render(<TooltipProvider delayDuration={0}>{cell}</TooltipProvider>));
  await act(async () => {
    const name = container.querySelector('s');

    if (how === 'focus') {
      name?.focus();
    } else {
      name?.dispatchEvent(new MouseEvent('pointermove', { bubbles: true }));
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  const said = document.querySelector('[role="tooltip"]')?.textContent;

  act(() => root.unmount());
  container.remove();

  return said;
}

describe('audit log cells', () => {
  it('strikes out the name of a resource that is gone, with no tag by it, and keeps its type', () => {
    const html = onScreen(<ResourceCell resource={DELETED_WORKFLOW} />);

    expect(html).toMatch(/<s [^>]*>Welcome<\/s>/);
    expect(html).toContain('Workflow');
    expect(html).not.toContain('Deleted');
  });

  it('says on hover why a name is struck out: deleted, or a former member for a person', async () => {
    const formerMember = { type: AuditResourceTypeEnum.MEMBER, id: 'user-1', name: 'Ann', isDeleted: true };

    expect(await said(<ResourceCell resource={DELETED_WORKFLOW} />)).toBe('Deleted');
    expect(await said(<ResourceCell resource={formerMember} />)).toBe('Former member');
    expect(await said(<ActorCell event={FORMER_MEMBER_ACTED} />)).toBe('Former member');
  });

  it('lets keyboard and screen reader users reach why a name is struck out', async () => {
    // Tab stops on the struck-out name and shows the same tooltip; a screen reader reads the reason after the name.
    expect(await said(<ResourceCell resource={DELETED_WORKFLOW} />, 'focus')).toBe('Deleted');
    expect(await said(<ActorCell event={FORMER_MEMBER_ACTED} />, 'focus')).toBe('Former member');
    expect(markup(<ResourceCell resource={DELETED_WORKFLOW} />)).toMatch(
      /<s [^>]*tabindex="0"[^>]*>Welcome<span class="sr-only"> \(Deleted\)<\/span><\/s>/
    );
    // A name that is still there has nothing to say, so Tab passes it by.
    expect(markup(<ResourceCell resource={{ ...DELETED_WORKFLOW, isDeleted: false }} />)).not.toContain('tabindex');
  });

  it('strikes out nothing that is still there', () => {
    expect(markup(<ResourceCell resource={{ ...DELETED_WORKFLOW, isDeleted: false }} />)).not.toMatch(/<s[\s>]/);
    expect(
      markup(
        <ActorCell event={{ ...FORMER_MEMBER_ACTED, actor: { ...FORMER_MEMBER_ACTED.actor, isFormerMember: false } }} />
      )
    ).not.toMatch(/<s[\s>]/);
  });

  it('draws a person who left as a gray figure with their name struck out, and no line under it saying so', () => {
    const html = onScreen(<ActorCell event={FORMER_MEMBER_ACTED} />);

    expect(html).toMatch(/<s [^>]*>Arthur Taylor<\/s>/);
    expect(html).not.toContain('>AT<');
    expect(html).toContain('bg-bg-weak');
    expect(html).not.toContain('Former member');
    expect(html).toContain('via CLI');
  });
});
