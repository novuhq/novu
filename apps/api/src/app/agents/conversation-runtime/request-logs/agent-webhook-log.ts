import { AsyncLocalStorage } from 'node:async_hooks';
import type { EventType, TraceStatus } from '@novu/application-generic';
import { AGENT_WEBHOOK_STATUS } from './agent-request-log.util';
import { describeAgentWebhookEvent } from './agent-webhook-event';

/** How long a webhook's row waits for its background work (Chat SDK handlers, the bridge call) before it is written. */
const SETTLE_TIMEOUT_MS = 5 * 60 * 1000;

type AgentWebhookOutcome = keyof typeof AGENT_WEBHOOK_STATUS;

/** A worse outcome replaces a better one: a handoff whose bridge then fails is a bridge failure. */
const OUTCOME_SEVERITY: Record<AgentWebhookOutcome, number> = {
  HANDLED: 1,
  MISCONFIGURED: 2,
  BRIDGE_FAILED: 3,
};

export type AgentWebhookTraceEventType = Extract<EventType, `agent_webhook_${string}`>;

export interface AgentWebhookTrace {
  createdAt: Date;
  eventType: AgentWebhookTraceEventType;
  status: TraceStatus;
  message: string;
}

export interface AgentWebhookRequestInfo {
  method: string;
  url: string;
  urlPattern: string;
  hostname: string;
  ip: string;
  userAgent: string;
  /** The raw payload; redacted and capped when the row is written. */
  body: unknown;
  /** The payload as Express parsed it, to read the event type and id from. Defaults to `body`. */
  parsedBody?: unknown;
}

export interface AgentWebhookTenant {
  organizationId: string;
  environmentId: string;
  agentId: string;
  integrationIdentifier: string;
  platform: string;
}

/**
 * Collects what happened to one inbound agent webhook, for its `requests_v2` row. Created by the dispatcher and
 * reachable from the code that handles the webhook — even in the background, after the platform was answered —
 * through `currentAgentWebhookLog`. Nothing is recorded unless Novu acted on the webhook or failed on it: a webhook
 * with no outcome (a bot's own message, chatter the agent ignores, a handshake, a retry) gets no row.
 */
export class AgentWebhookLog {
  readonly receivedAt = new Date();
  readonly startedAt = Date.now();
  tenant?: AgentWebhookTenant;
  eventType?: string;
  eventId?: string;
  private outcome?: AgentWebhookOutcome;
  private readonly traces: AgentWebhookTrace[] = [];
  private readonly pending = new Set<Promise<unknown>>();
  private closed = false;

  constructor(readonly request: AgentWebhookRequestInfo) {}

  /** The webhook belongs to this agent and integration; reads the event type and id from the payload. */
  resolved(tenant: AgentWebhookTenant): void {
    this.tenant = tenant;
    const described = describeAgentWebhookEvent(tenant.platform, this.request.parsedBody ?? this.request.body);
    this.eventType ??= described.eventType;
    this.eventId ??= described.eventId;
    this.trace(
      'agent_webhook_agent_resolved',
      'success',
      `Agent ${tenant.agentId} via ${tenant.integrationIdentifier}`
    );
  }

  /** A more precise event than the payload's own type (e.g. a platform event extracted from an interaction). */
  setEvent(event: { type?: string; id?: string }): void {
    if (event.type) this.eventType = event.type;
    if (event.id) this.eventId = event.id;
  }

  trace(eventType: AgentWebhookTraceEventType, status: TraceStatus, message: string): void {
    if (this.closed) return;

    this.traces.push({ createdAt: new Date(), eventType, status, message });
  }

  handedOff(message: string): void {
    this.trace('agent_webhook_handed_off', 'success', message);
    this.setOutcome('HANDLED');
  }

  misconfigured(reason: string): void {
    this.trace('agent_webhook_misconfigured', 'warning', reason);
    this.setOutcome('MISCONFIGURED');
  }

  bridgeResponded(message: string): void {
    this.trace('agent_webhook_bridge_responded', 'success', message);
    this.setOutcome('HANDLED');
  }

  bridgeFailed(reason: string): void {
    this.trace('agent_webhook_bridge_failed', 'error', reason);
    this.setOutcome('BRIDGE_FAILED');
  }

  /** Background work the row waits for before it is written. */
  track<T>(work: Promise<T>): Promise<T> {
    if (this.closed) return work;

    const settled = work.then(
      () => undefined,
      () => undefined
    );
    this.pending.add(settled);
    void settled.finally(() => this.pending.delete(settled));

    return work;
  }

  /** Waits for tracked work, including work tracked while waiting, then closes the log to further records. */
  async settle(timeoutMs = SETTLE_TIMEOUT_MS): Promise<void> {
    const deadline = Date.now() + timeoutMs;

    while (this.pending.size > 0 && Date.now() < deadline) {
      let timer: NodeJS.Timeout | undefined;
      const timeout = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
        timer.unref?.();
      });
      await Promise.race([Promise.allSettled([...this.pending]), timeout]);
      clearTimeout(timer);
    }

    if (this.pending.size > 0) {
      this.trace('agent_webhook_bridge_failed', 'warning', 'Still processing when the row was written');
    }

    this.closed = true;
  }

  /** Whether the webhook gets a row: it has a tenant and Novu acted on it or failed on it. */
  get loggable(): boolean {
    return !!this.tenant && !!this.outcome;
  }

  get statusCode(): number {
    return AGENT_WEBHOOK_STATUS[this.outcome ?? 'HANDLED'];
  }

  get recordedTraces(): readonly AgentWebhookTrace[] {
    return this.traces;
  }

  private setOutcome(outcome: AgentWebhookOutcome): void {
    if (this.closed) return;

    if (!this.outcome || OUTCOME_SEVERITY[outcome] > OUTCOME_SEVERITY[this.outcome]) {
      this.outcome = outcome;
    }
  }
}

const storage = new AsyncLocalStorage<AgentWebhookLog>();

export function runWithAgentWebhookLog<T>(log: AgentWebhookLog, fn: () => T): T {
  return storage.run(log, fn);
}

/**
 * The log of the webhook being handled, if any. With `agentId`, only that agent's log: work started by one webhook
 * (a cached client, a timer) can run later on behalf of another agent and must not write to the first one's row.
 */
export function currentAgentWebhookLog(agentId?: string): AgentWebhookLog | undefined {
  const log = storage.getStore();
  if (!log) return undefined;
  if (agentId && log.tenant && log.tenant.agentId !== agentId) return undefined;

  return log;
}
