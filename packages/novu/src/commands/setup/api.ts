import { createNovuAxios, extractNovuApiMessage } from '../shared/novu-http';

export type SetupCredentials = { secretKey: string; apiUrl: string };

export type SetupEnvironment = {
  id: string;
  name: string;
  /** `dev` or `prod`. Anything else is treated as not Development. */
  type: string;
  organizationId: string;
  /** What `<Inbox />` takes as `applicationIdentifier`. */
  applicationIdentifier: string;
};

export type SetupWorkflow = { workflowId: string; name: string; stepTypes: string[] };

export type NewWorkflow = {
  workflowId: string;
  name: string;
  steps: { name: string; type: 'in_app' | 'email'; controlValues: Record<string, unknown> }[];
};

export type TestTrigger = {
  workflowId: string;
  subscriberId: string;
  email?: string;
  payload: Record<string, unknown>;
};

export type TestTriggerResult = { acknowledged: boolean; status: string; transactionId?: string; errors: string[] };

/** What the setup commands need from the Novu API. The key decides the environment, so no call names one. */
export type SetupApi = {
  getEnvironment: () => Promise<SetupEnvironment>;
  listWorkflows: () => Promise<SetupWorkflow[]>;
  /** The workflow with this identifier, or nothing when there is none. */
  findWorkflow: (workflowId: string) => Promise<SetupWorkflow | undefined>;
  createWorkflow: (workflow: NewWorkflow) => Promise<SetupWorkflow>;
  trigger: (input: TestTrigger) => Promise<TestTriggerResult>;
};

/** A response the API gave with an error status. `status` 401 means the key is no longer accepted. */
export class SetupApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

const WORKFLOW_PAGE_SIZE = 100;
const MAX_WORKFLOW_PAGES = 50;

export function createSetupApi(credentials: SetupCredentials): SetupApi {
  const client = createNovuAxios({
    apiUrl: credentials.apiUrl,
    headers: { Authorization: `ApiKey ${credentials.secretKey}` },
  });

  async function request(method: 'GET' | 'POST', path: string, body?: unknown): Promise<Json> {
    let response: { status: number; data: unknown };
    try {
      response = await client.request({ url: path, method, data: body, validateStatus: () => true });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new SetupApiError(`Could not reach the Novu API at ${credentials.apiUrl}: ${reason}`, 0);
    }

    if (response.status >= 400) {
      const message = extractNovuApiMessage(response.data) ?? `The Novu API answered ${response.status}.`;
      throw new SetupApiError(message, response.status);
    }

    const data = asRecord(response.data)?.data;

    return asRecord(data) ?? {};
  }

  return {
    getEnvironment: async () => {
      const data = await request('GET', '/v1/environments/me');

      return {
        id: asString(data._id),
        name: asString(data.name),
        type: asString(data.type).toLowerCase(),
        organizationId: asString(data._organizationId),
        applicationIdentifier: asString(data.identifier),
      };
    },
    listWorkflows: async () => {
      const workflows: SetupWorkflow[] = [];

      // The API gives one page at a time. Stop at the total it reports, or at a page that adds nothing.
      for (let page = 0; page < MAX_WORKFLOW_PAGES; page += 1) {
        const data = await request('GET', `/v2/workflows?limit=${WORKFLOW_PAGE_SIZE}&offset=${workflows.length}`);
        const items = Array.isArray(data.workflows) ? data.workflows : [];
        workflows.push(...items.map(toWorkflow));

        const total = typeof data.totalCount === 'number' ? data.totalCount : workflows.length;
        if (items.length === 0 || workflows.length >= total) {
          break;
        }
      }

      return workflows;
    },
    findWorkflow: async (workflowId) => {
      try {
        return toWorkflow(await request('GET', `/v2/workflows/${encodeURIComponent(workflowId)}`));
      } catch (error) {
        if (error instanceof SetupApiError && error.status === 404) {
          return undefined;
        }
        throw error;
      }
    },
    createWorkflow: async (workflow) =>
      toWorkflow(await request('POST', '/v2/workflows', { ...workflow, active: true })),
    trigger: async (input) => {
      const data = await request('POST', '/v1/events/trigger', {
        name: input.workflowId,
        to: { subscriberId: input.subscriberId, ...(input.email ? { email: input.email } : {}) },
        payload: input.payload,
      });

      return {
        acknowledged: data.acknowledged === true,
        status: asString(data.status),
        transactionId: typeof data.transactionId === 'string' ? data.transactionId : undefined,
        errors: Array.isArray(data.error) ? data.error.map(String) : [],
      };
    },
  };
}

function toWorkflow(raw: unknown): SetupWorkflow {
  const workflow = asRecord(raw) ?? {};
  const overview = Array.isArray(workflow.stepTypeOverviews) ? workflow.stepTypeOverviews.map(String) : undefined;
  const steps = Array.isArray(workflow.steps) ? workflow.steps.map((step) => asString(asRecord(step)?.type)) : [];

  return {
    workflowId: asString(workflow.workflowId),
    name: asString(workflow.name),
    stepTypes: overview ?? steps,
  };
}

function asRecord(value: unknown): Json | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : undefined;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}
