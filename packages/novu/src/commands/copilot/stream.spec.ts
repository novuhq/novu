import { describe, expect, it } from 'vitest';
import { parseCopilotStream } from './stream';

function stream(...events: unknown[]): string {
  return `${events.map((event) => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}`).join('\n\n')}\n\n`;
}

describe('parseCopilotStream', () => {
  it('reads the reply, the tools used and the workflow a turn created', () => {
    const turn = parseCopilotStream(
      stream(
        { type: 'start', messageId: 'm1' },
        { type: 'tool-input-start', toolCallId: 'c1', toolName: 'setWorkflowMetadata' },
        { type: 'tool-input-start', toolCallId: 'c2', toolName: 'addStep' },
        { type: 'data-workflow-created', data: { type: 'workflow-created', workflowId: 'wf-internal-1' } },
        { type: 'tool-output-available', toolCallId: 'c1', output: {} },
        { type: 'tool-output-available', toolCallId: 'c2', output: {} },
        { type: 'text-delta', delta: 'Created the ' },
        { type: 'text-delta', delta: 'workflow.' },
        { type: 'finish' },
        '[DONE]'
      )
    );

    expect(turn).toEqual({
      text: 'Created the workflow.',
      tools: ['setWorkflowMetadata', 'addStep'],
      failedTools: [],
      createdWorkflowId: 'wf-internal-1',
    });
  });

  it('reads the reason a turn stopped', () => {
    const turn = parseCopilotStream(stream({ type: 'start' }, { type: 'error', errorText: ' Missing credentials. ' }));

    expect(turn.error).toBe('Missing credentials.');
    expect(turn.createdWorkflowId).toBeUndefined();
  });

  it('reports a tool call that failed and was not made good', () => {
    const turn = parseCopilotStream(
      stream(
        { type: 'tool-input-start', toolCallId: 'c1', toolName: 'addStep' },
        { type: 'tool-output-error', toolCallId: 'c1', errorText: 'Tool call failed with TimeoutError.' }
      )
    );

    expect(turn.tools).toEqual([]);
    expect(turn.failedTools).toEqual([{ name: 'addStep', error: 'Tool call failed with TimeoutError.' }]);
  });

  it('does not report a failed tool call that a later call of the same tool made good', () => {
    const turn = parseCopilotStream(
      stream(
        { type: 'tool-input-start', toolCallId: 'c1', toolName: 'addStep' },
        { type: 'tool-output-error', toolCallId: 'c1', errorText: 'subject is too long' },
        { type: 'tool-input-available', toolCallId: 'c2', toolName: 'addStep', input: {} },
        { type: 'tool-output-available', toolCallId: 'c2', output: {} }
      )
    );

    expect(turn.tools).toEqual(['addStep']);
    expect(turn.failedTools).toEqual([]);
  });

  it('skips lines it does not know', () => {
    const turn = parseCopilotStream(
      `: keep-alive\r\nevent: message\r\ndata: {not json}\r\ndata: {"type":"text-delta","delta":"Hi"}\r\n`
    );

    expect(turn).toEqual({ text: 'Hi', tools: [], failedTools: [] });
  });

  it('gives an empty turn for an empty stream', () => {
    expect(parseCopilotStream('')).toEqual({ text: '', tools: [], failedTools: [] });
  });
});
