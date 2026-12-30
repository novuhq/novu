/**
 * @vitest-environment jsdom
 */
import { AgentSetupStepEnum, StepTypeEnum } from '@novu/shared';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentProgressRow } from './agent-progress';
import { AgentProgressCard } from './agent-progress-card';

vi.mock('./agent-prompt-card', () => ({
  CopyPromptButton: () => null,
  DocsLink: () => null,
  OpenInAgentButton: () => null,
}));

function names(prefix: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) => `${prefix}-${index + 1}`);
}

function renderCard(eventCount: number, workflowCount: number): string {
  const rows: AgentProgressRow[] = [
    {
      id: AgentSetupStepEnum.EVENTS_FOUND,
      status: 'completed',
      title: 'Found events',
      details: names('event', eventCount),
    },
    { id: AgentSetupStepEnum.WORKFLOWS_CREATED, status: 'completed', title: 'Created workflows', details: [] },
    { id: AgentSetupStepEnum.INBOX_ADDED, status: 'current', title: 'Add Inbox', details: [] },
  ];
  const workflows = names('workflow', workflowCount).map((workflowId) => ({
    workflowId,
    name: workflowId,
    stepTypes: [StepTypeEnum.IN_APP],
  }));

  return renderToStaticMarkup(<AgentProgressCard rows={rows} workflows={workflows} />);
}

describe('AgentProgressCard', () => {
  it('shows the details of completed steps without a click', () => {
    const html = renderCard(3, 3);

    expect(html).toContain('event-3');
    expect(html).toContain('workflow-3');
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(2);
    expect(html).not.toContain('more</li>');
  });

  it('lists five items of a long step and counts the rest', () => {
    const html = renderCard(8, 7);

    expect(html).toContain('event-5');
    expect(html).not.toContain('event-6');
    expect(html).toContain('and 3 more');
    expect(html).toContain('workflow-5');
    expect(html).not.toContain('workflow-6');
    expect(html).toContain('and 2 more');
  });
});

describe('AgentProgressCard while the agent works', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function showProgress({ eventsFound, workflowsCreated }: { eventsFound: boolean; workflowsCreated: boolean }) {
    const rows: AgentProgressRow[] = [
      {
        id: AgentSetupStepEnum.EVENTS_FOUND,
        status: eventsFound ? 'completed' : 'current',
        title: 'Events',
        details: eventsFound ? ['event-1'] : [],
      },
      {
        id: AgentSetupStepEnum.WORKFLOWS_CREATED,
        status: workflowsCreated ? 'completed' : 'pending',
        title: 'Workflows',
        details: [],
      },
    ];
    const workflows = workflowsCreated
      ? [{ workflowId: 'workflow-1', name: 'workflow-1', stepTypes: [StepTypeEnum.IN_APP] }]
      : [];

    act(() => root.render(<AgentProgressCard rows={rows} workflows={workflows} />));
  }

  it('opens each step as it finishes', () => {
    showProgress({ eventsFound: false, workflowsCreated: false });
    expect(container.querySelectorAll('button[aria-expanded]')).toHaveLength(0);

    showProgress({ eventsFound: true, workflowsCreated: false });
    expect(container.textContent).toContain('event-1');

    showProgress({ eventsFound: true, workflowsCreated: true });
    expect(container.textContent).toContain('event-1');
    expect(container.textContent).toContain('workflow-1');
  });

  it('keeps a step closed when the next one finishes', () => {
    showProgress({ eventsFound: false, workflowsCreated: false });
    showProgress({ eventsFound: true, workflowsCreated: false });

    act(() => container.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click());
    expect(container.textContent).not.toContain('event-1');

    showProgress({ eventsFound: true, workflowsCreated: true });
    expect(container.textContent).not.toContain('event-1');
    expect(container.textContent).toContain('workflow-1');
  });
});
