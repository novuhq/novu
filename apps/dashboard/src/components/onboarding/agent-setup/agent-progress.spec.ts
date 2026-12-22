import { type AgentSetupProgress, AgentSetupStepEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import {
  buildAgentProgressRows,
  findAgentStalledAt,
  formatElapsed,
  isAgentConnected,
  isAgentInstallComplete,
  parseEventNames,
} from './agent-progress';

const T0 = '2026-12-21T10:00:00.000Z';
const at = (seconds: number) => new Date(Date.parse(T0) + seconds * 1000).toISOString();

function progressOf(
  completed: Partial<Record<AgentSetupStepEnum, { at?: number; note?: string }>>
): AgentSetupProgress {
  const ids = Object.values(AgentSetupStepEnum);

  return {
    steps: ids.map((id) => {
      const done = completed[id];

      return done
        ? { id, status: 'completed', completedAt: done.at === undefined ? undefined : at(done.at), note: done.note }
        : { id, status: 'pending' };
    }),
    currentStep: ids.find((id) => !completed[id]),
    workflows: completed[AgentSetupStepEnum.WORKFLOWS_CREATED]
      ? [
          { workflowId: 'comment-mentioned', name: 'Comment mentioned' },
          { workflowId: 'invite-accepted', name: 'Invite accepted' },
          { workflowId: 'payment-failed', name: 'Payment failed' },
        ]
      : [],
  };
}

describe('agent progress rows', () => {
  it('always gives the four agent steps, so the card keeps its height', () => {
    const rows = buildAgentProgressRows(progressOf({}));

    expect(rows.map((row) => row.status)).toEqual(['current', 'pending', 'pending', 'pending']);
    expect(rows.map((row) => row.title)).toEqual([
      'Sign in to Novu',
      'Find events worth a notification',
      'Create workflows',
      'Add <Inbox /> to your app',
    ]);
  });

  it('writes the completed steps as the design does, with the time from the start of the setup', () => {
    const rows = buildAgentProgressRows(
      progressOf({
        [AgentSetupStepEnum.SIGNED_IN]: { at: 4 },
        [AgentSetupStepEnum.EVENTS_FOUND]: { at: 12, note: 'comment-mentioned, invite-accepted,payment-failed' },
        [AgentSetupStepEnum.WORKFLOWS_CREATED]: { at: 26 },
        [AgentSetupStepEnum.INBOX_ADDED]: { at: 31, note: 'app/layout.tsx' },
      }),
      { workspace: 'Acme · Development', startedAt: T0 }
    );

    expect(rows.map((row) => [row.title, row.elapsed])).toEqual([
      ['Signed in to Acme · Development', '0:04'],
      ['Found 3 events worth a notification', '0:12'],
      ['Created 3 workflows', '0:26'],
      ['Added <Inbox /> to your app', '0:31'],
    ]);
    expect(rows[1].details).toEqual(['comment-mentioned', 'invite-accepted', 'payment-failed']);
    expect(rows[3].details).toEqual(['app/layout.tsx']);
  });

  it('counts from the first step when the screen was opened after it, as after a reload on another device', () => {
    const rows = buildAgentProgressRows(
      progressOf({ [AgentSetupStepEnum.SIGNED_IN]: { at: 4 }, [AgentSetupStepEnum.EVENTS_FOUND]: { at: 70 } }),
      { startedAt: at(500) }
    );

    expect(rows.map((row) => row.elapsed)).toEqual(['0:00', '1:06', undefined, undefined]);
    expect(rows[2].status).toBe('current');
  });

  it('shows no time for a step whose time Novu does not know', () => {
    const rows = buildAgentProgressRows(progressOf({ [AgentSetupStepEnum.SIGNED_IN]: {} }));

    expect(rows[0].status).toBe('completed');
    expect(rows[0].elapsed).toBeUndefined();
  });

  it('shows no time for a workflow the organization had long before the setup', () => {
    const rows = buildAgentProgressRows(
      progressOf({
        [AgentSetupStepEnum.SIGNED_IN]: { at: 4 },
        [AgentSetupStepEnum.EVENTS_FOUND]: { at: 12 },
        [AgentSetupStepEnum.WORKFLOWS_CREATED]: { at: -90 * 24 * 60 * 60 },
        [AgentSetupStepEnum.INBOX_ADDED]: { at: 31 },
      }),
      { startedAt: T0 }
    );

    expect(rows.map((row) => row.elapsed)).toEqual(['0:04', '0:12', undefined, '0:31']);
  });

  it('uses the singular for one event and one workflow', () => {
    const progress = progressOf({
      [AgentSetupStepEnum.SIGNED_IN]: { at: 1 },
      [AgentSetupStepEnum.EVENTS_FOUND]: { at: 2, note: 'comment-mentioned' },
      [AgentSetupStepEnum.WORKFLOWS_CREATED]: { at: 3 },
    });
    progress.workflows = [progress.workflows[0]];

    const rows = buildAgentProgressRows(progress);

    expect(rows[1].title).toBe('Found 1 event worth a notification');
    expect(rows[2].title).toBe('Created 1 workflow');
  });
});

describe('agent progress state', () => {
  it('is connected when the agent signed in', () => {
    expect(isAgentConnected(undefined)).toBe(false);
    expect(isAgentConnected(progressOf({}))).toBe(false);
    expect(isAgentConnected(progressOf({ [AgentSetupStepEnum.SIGNED_IN]: { at: 1 } }))).toBe(true);
  });

  it('is installed when the four agent steps are completed', () => {
    const three = {
      [AgentSetupStepEnum.SIGNED_IN]: { at: 1 },
      [AgentSetupStepEnum.EVENTS_FOUND]: { at: 2 },
      [AgentSetupStepEnum.WORKFLOWS_CREATED]: { at: 3 },
    };

    expect(isAgentInstallComplete(progressOf(three))).toBe(false);
    expect(isAgentInstallComplete(progressOf({ ...three, [AgentSetupStepEnum.INBOX_ADDED]: { at: 4 } }))).toBe(true);
  });
});

describe('stalled agent', () => {
  const quietSince = (seconds: number, completed: Parameters<typeof progressOf>[0]): AgentSetupProgress => ({
    ...progressOf(completed),
    lastActivityAt: at(seconds),
  });

  it('is stalled 2 minutes after the last thing the agent did', () => {
    const progress = quietSince(12, {
      [AgentSetupStepEnum.SIGNED_IN]: { at: 4 },
      [AgentSetupStepEnum.EVENTS_FOUND]: { at: 12 },
    });

    expect(findAgentStalledAt(progress)).toBe(at(132));
  });

  it('moves ahead with a new report, so progress resumes', () => {
    const before = quietSince(4, { [AgentSetupStepEnum.SIGNED_IN]: { at: 4 } });
    const after = quietSince(200, {
      [AgentSetupStepEnum.SIGNED_IN]: { at: 4 },
      [AgentSetupStepEnum.EVENTS_FOUND]: { at: 200 },
    });

    expect(findAgentStalledAt(before)).toBe(at(124));
    expect(findAgentStalledAt(after)).toBe(at(320));
  });

  it('never stalls before the agent connects, after its four steps, or without a last activity', () => {
    const installed = {
      [AgentSetupStepEnum.SIGNED_IN]: { at: 4 },
      [AgentSetupStepEnum.EVENTS_FOUND]: { at: 12 },
      [AgentSetupStepEnum.WORKFLOWS_CREATED]: { at: 26 },
      [AgentSetupStepEnum.INBOX_ADDED]: { at: 31 },
    };

    expect(findAgentStalledAt(undefined)).toBeUndefined();
    expect(findAgentStalledAt(quietSince(0, {}))).toBeUndefined();
    expect(findAgentStalledAt(quietSince(31, installed))).toBeUndefined();
    expect(findAgentStalledAt(progressOf({ [AgentSetupStepEnum.SIGNED_IN]: { at: 4 } }))).toBeUndefined();
  });

  it('puts the stalled row in place of the current one and keeps the other rows as they were', () => {
    const progress = quietSince(12, {
      [AgentSetupStepEnum.SIGNED_IN]: { at: 4 },
      [AgentSetupStepEnum.EVENTS_FOUND]: { at: 12, note: 'comment.mentioned, invite.accepted' },
    });
    const live = buildAgentProgressRows(progress, { startedAt: T0 });
    const stalled = buildAgentProgressRows(progress, { startedAt: T0, stalledAt: findAgentStalledAt(progress) });

    expect(stalled).toHaveLength(live.length);
    expect(stalled[2]).toEqual({
      id: AgentSetupStepEnum.WORKFLOWS_CREATED,
      status: 'stalled',
      title: 'No update for 2 min',
      elapsed: '2:12',
      details: [],
      hint: 'Check your agent, or copy the prompt again',
    });
    expect(buildAgentProgressRows(progress, { stalledAt: at(132), agentLabel: 'Grok Build' })[2].hint).toBe(
      'Check Grok Build, or copy the prompt again'
    );
    expect([stalled[0], stalled[1], stalled[3]]).toEqual([live[0], live[1], live[3]]);
  });
});

describe('helpers', () => {
  it('reads event names from the note', () => {
    expect(parseEventNames(undefined)).toEqual([]);
    expect(parseEventNames(' a, b ,,c ')).toEqual(['a', 'b', 'c']);
  });

  it('formats the elapsed time as m:ss', () => {
    expect(formatElapsed(T0, at(4))).toBe('0:04');
    expect(formatElapsed(T0, at(125))).toBe('2:05');
    expect(formatElapsed(at(5), T0)).toBeUndefined();
    expect(formatElapsed(undefined, T0)).toBeUndefined();
    expect(formatElapsed(T0, at(60 * 60 + 1))).toBeUndefined();
  });
});
