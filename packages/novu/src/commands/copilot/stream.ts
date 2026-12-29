/** What one Copilot turn said and did, read from the event stream the API sends. */
export type CopilotTurn = {
  /** The Copilot's reply to the request. */
  text: string;
  /** Why the turn stopped early: no LLM key on the server, the token budget is used up, flagged content. */
  error?: string;
  /** The internal id of the workflow the turn created. Absent when the turn changed an existing one or made nothing. */
  createdWorkflowId?: string;
  /** The names of the tools that did their work, in order: `setWorkflowMetadata`, `addStep`, … */
  tools: string[];
  /** Tool calls that failed and that no later call of the same tool made good. */
  failedTools: { name: string; error: string }[];
};

type StreamEvent = Record<string, unknown>;

/**
 * Reads a whole `text/event-stream` body of `/v2/ai/chat-stream`. Lines that are not `data: <json>` are skipped, so a
 * new event type or a keep-alive comment does not break it.
 */
export function parseCopilotStream(raw: string): CopilotTurn {
  const turn: CopilotTurn = { text: '', tools: [], failedTools: [] };
  const toolNames = new Map<string, string>();

  for (const event of readEvents(raw)) {
    if (!readToolEvent(event, turn, toolNames)) {
      readTurnEvent(event, turn);
    }
  }

  turn.text = turn.text.trim();

  return turn;
}

/** The events of one tool call share its `toolCallId`; only the first ones carry the tool's name. */
function readToolEvent(event: StreamEvent, turn: CopilotTurn, toolNames: Map<string, string>): boolean {
  const toolCallId = typeof event.toolCallId === 'string' ? event.toolCallId : '';
  const name = toolNames.get(toolCallId) ?? 'tool';

  switch (event.type) {
    case 'tool-input-start':
    case 'tool-input-available':
      if (typeof event.toolName === 'string') {
        toolNames.set(toolCallId, event.toolName);
      }

      return true;
    case 'tool-output-available':
      turn.tools.push(name);
      // The Copilot reads a failed call's message and calls the tool again: a later success makes the failure good.
      turn.failedTools = turn.failedTools.filter((failed) => failed.name !== name);

      return true;
    case 'tool-output-error':
      turn.failedTools.push({ name, error: readErrorText(event.errorText) });

      return true;
    default:
      return false;
  }
}

function readTurnEvent(event: StreamEvent, turn: CopilotTurn): void {
  if (event.type === 'text-delta' && typeof event.delta === 'string') {
    turn.text += event.delta;
  } else if (event.type === 'error') {
    turn.error = readErrorText(event.errorText);
  } else if (event.type === 'data-workflow-created') {
    const workflowId = asRecord(event.data)?.workflowId;
    if (typeof workflowId === 'string') {
      turn.createdWorkflowId = workflowId;
    }
  }
}

function readErrorText(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value.trim() : 'Unknown error';
}

function readEvents(raw: string): StreamEvent[] {
  const events: StreamEvent[] = [];

  for (const line of raw.split(/\r?\n/)) {
    if (!line.startsWith('data:')) {
      continue;
    }

    try {
      const event = asRecord(JSON.parse(line.slice('data:'.length).trim()));
      if (event) {
        events.push(event);
      }
    } catch {
      // `[DONE]` and anything else that is not JSON.
    }
  }

  return events;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}
