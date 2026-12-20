/** What one Copilot turn said and did, read from the event stream the API sends. */
export type CopilotTurn = {
  /** The Copilot's reply to the request. */
  text: string;
  /** Why the turn stopped early: no LLM key on the server, the token budget is used up, flagged content. */
  error?: string;
  /** The internal id of the workflow the turn created. Absent when the turn changed an existing one or made nothing. */
  createdWorkflowId?: string;
  /** The names of the tools the Copilot used, in order: `setWorkflowMetadata`, `addStep`, … */
  tools: string[];
};

type StreamEvent = Record<string, unknown>;

/**
 * Reads a whole `text/event-stream` body of `/v2/ai/chat-stream`. Lines that are not `data: <json>` are skipped, so a
 * new event type or a keep-alive comment does not break it.
 */
export function parseCopilotStream(raw: string): CopilotTurn {
  const turn: CopilotTurn = { text: '', tools: [] };

  for (const event of readEvents(raw)) {
    if (event.type === 'text-delta' && typeof event.delta === 'string') {
      turn.text += event.delta;
    } else if (event.type === 'tool-input-start' && typeof event.toolName === 'string') {
      turn.tools.push(event.toolName);
    } else if (event.type === 'error') {
      turn.error =
        typeof event.errorText === 'string' && event.errorText.trim() ? event.errorText.trim() : 'Unknown error';
    } else if (event.type === 'data-workflow-created') {
      const workflowId = asRecord(event.data)?.workflowId;
      if (typeof workflowId === 'string') {
        turn.createdWorkflowId = workflowId;
      }
    }
  }

  turn.text = turn.text.trim();

  return turn;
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
