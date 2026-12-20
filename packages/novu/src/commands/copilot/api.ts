import { randomUUID } from 'node:crypto';
import { createNovuAxios, extractNovuApiMessage } from '../shared/novu-http';
import { type CopilotTurn, parseCopilotStream } from './stream';

export type CopilotCredentials = { secretKey: string; apiUrl: string };

export type CopilotWorkflowStep = { type: string; name: string; subject?: string };

export type CopilotWorkflow = {
  /** The internal id: what a Copilot chat is tied to. */
  id: string;
  /** The trigger identifier. */
  workflowId: string;
  name: string;
  steps: CopilotWorkflowStep[];
  /** The payload fields the workflow uses, with whether a trigger must send them. */
  payload: { name: string; required: boolean }[];
  /** A payload the API made from the workflow's schema: every field with a value of the right type. */
  payloadExample?: Record<string, unknown>;
};

/** What `novu copilot` needs from the Novu API. The key decides the environment, so no call names one. */
export type CopilotApi = {
  /** `dev` or `prod`, with the environment's name. */
  getEnvironment: () => Promise<{ name: string; type: string }>;
  /** The workflow with this trigger identifier or internal id, or nothing when there is none. */
  findWorkflow: (identifier: string) => Promise<CopilotWorkflow | undefined>;
  /** Opens a Copilot chat: on an existing workflow, or with no workflow to have the Copilot create one. */
  createChat: (workflowId?: string) => Promise<string>;
  /** Sends one request and waits for the whole turn. */
  send: (chatId: string, request: string) => Promise<CopilotTurn & { messageId: string }>;
  /** Accepts what the turn changed, as the dashboard's Keep button does. */
  keepChanges: (chatId: string, messageId: string) => Promise<void>;
};

/** A response the API gave with an error status. `status` 0: the API was not reached. */
export class CopilotApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

/** A JSON answer's `data`, or the text of a streamed one. */
type ApiBody = { data: Json; text: string };

/** A turn runs several model calls. The API's own limits end a turn that takes too long; this only stops a hung connection. */
const TURN_TIMEOUT_MS = 5 * 60_000;

export function createCopilotApi(credentials: CopilotCredentials): CopilotApi {
  const client = createNovuAxios({
    apiUrl: credentials.apiUrl,
    headers: { Authorization: `ApiKey ${credentials.secretKey}` },
  });

  async function request(
    method: 'GET' | 'POST',
    path: string,
    body?: unknown,
    stream?: { timeoutMs: number }
  ): Promise<ApiBody> {
    let response: { status: number; data: unknown };
    try {
      response = await client.request({
        url: path,
        method,
        data: body,
        validateStatus: () => true,
        ...(stream ? { responseType: 'text' as const, timeout: stream.timeoutMs } : {}),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new CopilotApiError(`Could not reach the Novu API at ${credentials.apiUrl}: ${reason}`, 0);
    }

    if (response.status >= 400) {
      const message = errorMessage(response.data) ?? `The Novu API answered ${response.status}.`;
      throw new CopilotApiError(message, response.status);
    }

    return {
      data: asRecord(asRecord(response.data)?.data) ?? {},
      text: typeof response.data === 'string' ? response.data : '',
    };
  }

  async function requestData(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Json> {
    return (await request(method, path, body)).data;
  }

  return {
    getEnvironment: async () => {
      const data = await requestData('GET', '/v1/environments/me');

      return { name: asString(data.name), type: asString(data.type).toLowerCase() };
    },
    findWorkflow: async (identifier) => {
      try {
        return toWorkflow(await requestData('GET', `/v2/workflows/${encodeURIComponent(identifier)}`));
      } catch (error) {
        if (error instanceof CopilotApiError && error.status === 404) {
          return undefined;
        }
        throw error;
      }
    },
    createChat: async (workflowId) => {
      const data = await requestData('POST', '/v2/ai/chat', {
        resourceType: 'workflow',
        ...(workflowId ? { resourceId: workflowId } : {}),
      });

      return asString(data._id);
    },
    send: async (chatId, text) => {
      const messageId = randomUUID();
      const { text: raw } = await request(
        'POST',
        '/v2/ai/chat-stream',
        {
          id: chatId,
          agentType: 'generate-workflow',
          message: { id: messageId, role: 'user', parts: [{ type: 'text', text }] },
        },
        { timeoutMs: TURN_TIMEOUT_MS }
      );

      return { ...parseCopilotStream(raw), messageId };
    },
    keepChanges: async (chatId, messageId) => {
      await request('POST', '/v2/ai/keep-changes', { chatId, messageId });
    },
  };
}

function toWorkflow(workflow: Json): CopilotWorkflow {
  const steps = Array.isArray(workflow.steps) ? workflow.steps : [];
  const schema = asRecord(workflow.payloadSchema);
  const required = Array.isArray(schema?.required) ? schema.required.map(String) : [];

  return {
    id: asString(workflow._id),
    workflowId: asString(workflow.workflowId),
    name: asString(workflow.name),
    steps: steps.map((raw) => {
      const step = asRecord(raw) ?? {};
      const subject = asRecord(asRecord(step.controls)?.values)?.subject;

      return {
        type: asString(step.type),
        name: asString(step.name),
        ...(typeof subject === 'string' && subject ? { subject } : {}),
      };
    }),
    payload: Object.keys(asRecord(schema?.properties) ?? {}).map((name) => ({
      name,
      required: required.includes(name),
    })),
    ...(asRecord(workflow.payloadExample) ? { payloadExample: asRecord(workflow.payloadExample) } : {}),
  };
}

/** The API's own message for an error. A streamed request gives its error body as text. */
function errorMessage(data: unknown): string | undefined {
  if (typeof data !== 'string') {
    return extractNovuApiMessage(data);
  }

  try {
    return extractNovuApiMessage(JSON.parse(data));
  } catch {
    return undefined;
  }
}

function asRecord(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
