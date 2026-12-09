import { Injectable } from '@nestjs/common';
import {
  FeatureFlagsService,
  generateObjectId,
  LogRepository,
  mapEventTypeToTitle,
  PinoLogger,
  RequestLogRepository,
  RequestLogSourceEnum,
  RequestTraceInput,
  TraceLogRepository,
  TraceStatus,
} from '@novu/application-generic';
import { FeatureFlagsKeysEnum } from '@novu/shared';
import type { RequestLogRow } from '../../../shared/utils/mappers';
import type { PlatformApiOutcome } from '../platform-events/platform-api/platform-api.strategies';
import { agentLogPath, platformApiLogStatus, toLogBody } from './agent-request-log.util';
import type { AgentWebhookLog } from './agent-webhook-log';

export const WEBHOOK_METHOD = 'WEBHOOK';

/** A finished platform API proxy call, as the controller saw it. */
export interface PlatformApiCallLog {
  requestId?: string;
  startedAt: number;
  organizationId: string;
  environmentId: string;
  userId: string;
  authType: string;
  apiKeyLast4?: string;
  url: string;
  urlPattern: string;
  hostname: string;
  ip: string;
  userAgent: string;
  transactionId?: string;
  platform?: string;
  /** The platform API method or path the caller asked for (`chat.unfurl`). */
  apiMethod?: string;
  requestBody: unknown;
  /** What Novu answered the caller: the proxy's `{ status, headers, body }`, or Novu's error. */
  responseBody: unknown;
  novuStatus: number;
  platformStatus?: number;
  outcome?: PlatformApiOutcome;
  timedOut?: boolean;
}

/**
 * Writes the `requests_v2` rows for agent traffic: inbound webhooks (source `agent_webhook`) and platform API proxy
 * calls (source `http`). Every write needs `IS_ANALYTICS_LOGS_ENABLED=true`; webhook rows also need the
 * organization's `IS_AGENT_WEBHOOK_LOGS_ENABLED`. Failures are logged and swallowed: a lost row never breaks the
 * webhook or the call.
 */
@Injectable()
export class AgentRequestLogWriter {
  constructor(
    private readonly requestLogRepository: RequestLogRepository,
    private readonly traceLogRepository: TraceLogRepository,
    private readonly featureFlagsService: FeatureFlagsService,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  static isAnalyticsLogsEnabled(): boolean {
    return process.env.IS_ANALYTICS_LOGS_ENABLED === 'true';
  }

  /** Writes the webhook's row once its background work settled, when Novu acted on it or failed on it. */
  async writeWebhook(log: AgentWebhookLog): Promise<void> {
    try {
      await log.settle();

      const { tenant } = log;
      if (!log.loggable || !tenant || !AgentRequestLogWriter.isAnalyticsLogsEnabled()) {
        return;
      }

      const isEnabled = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_AGENT_WEBHOOK_LOGS_ENABLED,
        defaultValue: false,
        organization: { _id: tenant.organizationId },
        environment: { _id: tenant.environmentId },
      });
      if (!isEnabled) {
        return;
      }

      const id = `${this.requestLogRepository.identifierPrefix}${generateObjectId()}`;
      const transactionId = log.eventId ?? `txn_${generateObjectId()}`;
      const row: RequestLogRow = {
        id,
        created_at: LogRepository.formatDateTime64(log.receivedAt),
        path: agentLogPath(tenant.platform, log.eventType),
        url: log.request.url,
        url_pattern: log.request.urlPattern,
        hostname: log.request.hostname,
        status_code: log.statusCode,
        method: WEBHOOK_METHOD,
        transaction_id: transactionId,
        ip: log.request.ip,
        user_agent: log.request.userAgent,
        request_body: toLogBody(log.request.body),
        response_body: '',
        user_id: '',
        organization_id: tenant.organizationId,
        environment_id: tenant.environmentId,
        auth_type: '',
        duration_ms: Date.now() - log.startedAt,
        source: RequestLogSourceEnum.AGENT_WEBHOOK,
        api_key_last4: '',
      };

      await this.requestLogRepository.create(row, {
        organizationId: tenant.organizationId,
        environmentId: tenant.environmentId,
      });

      await this.writeTraces(id, tenant, [
        {
          createdAt: log.receivedAt,
          eventType: 'agent_webhook_received',
          status: 'success',
          message: `${log.request.method} ${tenant.platform} webhook`,
        },
        ...log.recordedTraces,
      ]);
    } catch (err) {
      this.logger.warn({ err, agentId: log.tenant?.agentId }, 'Failed to write the agent webhook request log');
    }
  }

  async writePlatformApiCall(call: PlatformApiCallLog): Promise<void> {
    if (!AgentRequestLogWriter.isAnalyticsLogsEnabled()) {
      return;
    }

    try {
      const id = call.requestId ?? `${this.requestLogRepository.identifierPrefix}${generateObjectId()}`;
      const statusCode = platformApiLogStatus(call);
      const row: RequestLogRow = {
        id,
        created_at: LogRepository.formatDateTime64(new Date(call.startedAt)),
        path: agentLogPath(call.platform, call.apiMethod),
        url: call.url,
        url_pattern: call.urlPattern,
        hostname: call.hostname,
        status_code: statusCode,
        method: 'POST',
        transaction_id: call.transactionId ?? '',
        ip: call.ip,
        user_agent: call.userAgent,
        request_body: toLogBody(call.requestBody),
        response_body: toLogBody(call.responseBody),
        user_id: call.userId,
        organization_id: call.organizationId,
        environment_id: call.environmentId,
        auth_type: call.authType,
        duration_ms: Date.now() - call.startedAt,
        source: RequestLogSourceEnum.HTTP,
        api_key_last4: call.apiKeyLast4 ?? '',
      };

      await this.requestLogRepository.create(row, {
        organizationId: call.organizationId,
        environmentId: call.environmentId,
        userId: call.userId,
      });

      await this.writeTraces(id, { organizationId: call.organizationId, environmentId: call.environmentId }, [
        {
          createdAt: new Date(),
          eventType: 'agent_platform_api_responded',
          status: statusCode >= 400 ? (call.novuStatus >= 400 && !call.timedOut ? 'error' : 'warning') : 'success',
          message: describePlatformApiOutcome(call),
        },
      ]);
    } catch (err) {
      this.logger.warn({ err }, 'Failed to write the platform API request log');
    }
  }

  private async writeTraces(
    requestLogId: string,
    tenant: { organizationId: string; environmentId: string },
    traces: Array<{
      createdAt: Date;
      eventType: RequestTraceInput['event_type'];
      status: TraceStatus;
      message: string;
    }>
  ): Promise<void> {
    await this.traceLogRepository.createRequest(
      traces.map((trace) => ({
        created_at: LogRepository.formatDateTime64(trace.createdAt),
        organization_id: tenant.organizationId,
        environment_id: tenant.environmentId,
        user_id: '',
        subscriber_id: '',
        external_subscriber_id: '',
        raw_data: '',
        entity_id: requestLogId,
        workflow_run_identifier: '',
        workflow_id: '',
        provider_id: '',
        event_type: trace.eventType,
        title: mapEventTypeToTitle(trace.eventType),
        status: trace.status,
        message: trace.message,
      }))
    );
  }
}

/** One line on what the platform answered and what Novu answered the caller. Codes only, never content. */
export function describePlatformApiOutcome(
  call: Pick<PlatformApiCallLog, 'platform' | 'platformStatus' | 'outcome' | 'timedOut' | 'novuStatus'>
): string {
  const platform = call.platform ?? 'The platform';
  const parts: string[] = [];

  if (call.timedOut) {
    parts.push(`${platform} did not answer in time`);
  } else if (call.platformStatus !== undefined) {
    parts.push(`${platform} answered HTTP ${call.platformStatus}`);
    if (call.outcome?.ok !== undefined) parts.push(`ok: ${call.outcome.ok}`);
    if (call.outcome?.error) parts.push(`error: ${call.outcome.error}`);
    if (call.outcome?.warning) parts.push(`warning: ${call.outcome.warning}`);
  } else {
    parts.push('Novu did not call the platform');
  }

  parts.push(`Novu answered the caller HTTP ${call.novuStatus}`);

  return parts.join(' · ');
}
