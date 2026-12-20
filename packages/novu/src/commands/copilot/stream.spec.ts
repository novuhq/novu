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
        { type: 'text-delta', delta: 'Created the ' },
        { type: 'text-delta', delta: 'workflow.' },
        { type: 'finish' },
        '[DONE]'
      )
    );

    expect(turn).toEqual({
      text: 'Created the workflow.',
      tools: ['setWorkflowMetadata', 'addStep'],
      createdWorkflowId: 'wf-internal-1',
    });
  });

  it('reads the reason a turn stopped', () => {
    const turn = parseCopilotStream(stream({ type: 'start' }, { type: 'error', errorText: ' Missing credentials. ' }));

    expect(turn.error).toBe('Missing credentials.');
    expect(turn.createdWorkflowId).toBeUndefined();
  });

  it('skips lines it does not know', () => {
    const turn = parseCopilotStream(
      `: keep-alive\r\nevent: message\r\ndata: {not json}\r\ndata: {"type":"text-delta","delta":"Hi"}\r\n`
    );

    expect(turn).toEqual({ text: 'Hi', tools: [] });
  });

  it('gives an empty turn for an empty stream', () => {
    expect(parseCopilotStream('')).toEqual({ text: '', tools: [] });
  });
});
