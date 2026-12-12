import { HttpHeaderKeysEnum } from '../../constants/http-headers.constants';
import type { Agent } from './agent.types';
import type {
  AgentPlatformEventBridgeRequest,
  AgentPlatformName,
  PlatformApi,
  PlatformApiRequest,
  PlatformApiResponse,
  PlatformEvent,
  PlatformEventContext,
  PlatformEventHandlerArgs,
} from './platform-event.types';

type FetchLike = typeof fetch;

function encode(value: string): string {
  return encodeURIComponent(value);
}

/** Throws when Novu itself refused the call (auth, flag, blocklist); the platform's own errors come back as data. */
export class PlatformApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'PlatformApiError';
  }
}

interface PlatformApiClientOptions {
  apiUrl: string;
  secretKey: string;
  agentId: string;
  integrationIdentifier: string;
  workspaceId?: string;
  /** Sent as the `novu-transaction-id` header, so each call is listed with the webhook that raised the event. */
  transactionId?: string;
  fetch?: FetchLike;
}

function platformApiHeaders(options: PlatformApiClientOptions): Record<string, string> {
  return {
    'Content-Type': 'application/json',
    Authorization: `ApiKey ${options.secretKey}`,
    // Links the call to the webhook that started the handler in the API Logs.
    ...(options.transactionId ? { [HttpHeaderKeysEnum.NOVU_TRANSACTION_ID]: options.transactionId } : {}),
  };
}

/** `ctx.platformApi`, also usable on its own outside a handler. */
export function createPlatformApi(options: PlatformApiClientOptions): PlatformApi {
  const doFetch = options.fetch ?? fetch;
  const url = `${options.apiUrl.replace(/\/$/, '')}/v1/agents/${encode(options.agentId)}/integrations/${encode(
    options.integrationIdentifier
  )}/platform-api`;

  const request = async <TBody>(req: PlatformApiRequest): Promise<PlatformApiResponse<TBody>> => {
    const workspaceId = req.workspaceId ?? options.workspaceId;
    const response = await doFetch(url, {
      method: 'POST',
      headers: platformApiHeaders(options),
      body: JSON.stringify({
        method: req.method ?? 'POST',
        path: req.path,
        ...(req.query ? { query: req.query } : {}),
        ...(req.body !== undefined ? { body: req.body } : {}),
        ...(workspaceId ? { workspaceId } : {}),
      }),
    });

    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      parsed = text;
    }

    if (!response.ok) {
      const message =
        (parsed as { message?: unknown } | undefined)?.message ?? `Platform API proxy failed with ${response.status}`;
      throw new PlatformApiError(Array.isArray(message) ? message.join(', ') : String(message), response.status);
    }

    // The API wraps responses in `{ data }`.
    const data = (parsed as { data?: PlatformApiResponse<TBody> } | undefined)?.data ?? parsed;

    return data as PlatformApiResponse<TBody>;
  };

  return {
    request,
    async call<TBody>(method: string, args?: Record<string, unknown>): Promise<TBody> {
      const response = await request<TBody>({
        method: 'POST',
        path: `/${method.replace(/^\//, '')}`,
        body: args ?? {},
      });

      return response.body;
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Reads an `onPlatformEvent` bridge request, or `null` when the body is not one. */
export function parsePlatformEventBridgeRequest(body: unknown): AgentPlatformEventBridgeRequest | null {
  if (!isRecord(body) || !isRecord(body.platformEvent) || !isRecord(body.platformEvent.payload)) {
    return null;
  }

  const { platformEvent } = body;
  const { payload } = platformEvent;
  if (!isRecord(payload)) {
    return null;
  }

  const agentId = nonEmptyString(body.agentId);
  const integrationIdentifier = nonEmptyString(body.integrationIdentifier);
  const platform = nonEmptyString(body.platform);
  const apiUrl = nonEmptyString(body.apiUrl);
  const id = nonEmptyString(platformEvent.id);
  const type = nonEmptyString(platformEvent.type);
  if (!agentId || !integrationIdentifier || !platform || !apiUrl || !id || !type) {
    return null;
  }

  const workspaceId = nonEmptyString(platformEvent.workspaceId);
  const subscriberId = nonEmptyString(platformEvent.subscriberId) ?? null;
  const transactionId = nonEmptyString(body.transactionId);

  return {
    version: typeof body.version === 'number' ? body.version : 1,
    timestamp: nonEmptyString(body.timestamp) ?? new Date().toISOString(),
    deliveryId: nonEmptyString(body.deliveryId) ?? id,
    event: 'onPlatformEvent',
    agentId,
    integrationIdentifier,
    platform,
    apiUrl,
    ...(transactionId ? { transactionId } : {}),
    platformEvent: {
      id,
      type,
      payload,
      ...(workspaceId ? { workspaceId } : {}),
      subscriberId,
      integrationIdentifier: nonEmptyString(platformEvent.integrationIdentifier) ?? integrationIdentifier,
      receivedAt: nonEmptyString(platformEvent.receivedAt) ?? new Date().toISOString(),
    },
  };
}

function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function toPlatformEvent(data: AgentPlatformEventBridgeRequest['platformEvent']): PlatformEvent {
  return {
    ...data,
    is(type: string) {
      return data.type === type;
    },
  } as PlatformEvent;
}

function createContext(bridge: AgentPlatformEventBridgeRequest, secretKey: string, fetchImpl?: FetchLike) {
  const base = bridge.apiUrl.replace(/\/$/, '');
  const ctx: PlatformEventContext = {
    agentId: bridge.agentId,
    platform: bridge.platform as AgentPlatformName,
    integrationIdentifier: bridge.integrationIdentifier,
    platformApi: createPlatformApi({
      apiUrl: base,
      secretKey,
      agentId: bridge.agentId,
      integrationIdentifier: bridge.integrationIdentifier,
      workspaceId: bridge.platformEvent.workspaceId,
      transactionId: bridge.transactionId,
      fetch: fetchImpl,
    }),
  };

  return ctx;
}

export interface DispatchPlatformEventOptions {
  agent: Agent;
  bridge: AgentPlatformEventBridgeRequest;
  secretKey: string;
  logger?: { error: (...args: unknown[]) => void };
  fetch?: FetchLike;
}

/** Runs `onPlatformEvent`. A missing handler is a no-op; a failure is logged, never retried. */
export async function dispatchPlatformEvent(options: DispatchPlatformEventOptions): Promise<void> {
  const handler = options.agent.handlers.onPlatformEvent;
  if (!handler) {
    return;
  }

  const { bridge } = options;
  const ctx = createContext(bridge, options.secretKey, options.fetch);
  const event = toPlatformEvent(bridge.platformEvent);

  try {
    // Every form accepts the full arguments; a handler that declares fewer ignores the rest.
    await (handler as (...args: PlatformEventHandlerArgs) => void | Promise<void>)(
      ...([ctx.platform, event, ctx] as PlatformEventHandlerArgs)
    );
  } catch (err) {
    options.logger?.error(
      `[agent:${options.agent.id}] onPlatformEvent failed (${bridge.platform}/${bridge.platformEvent.type})`,
      err
    );
  }
}
