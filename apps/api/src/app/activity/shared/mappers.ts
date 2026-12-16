import { RequestLogSource } from '@novu/application-generic';
import { TraceResponseDto } from '../dtos/get-request.response.dto';
import { RequestLogResponseDto } from '../dtos/get-requests.response.dto';
import { GetRequestLogFetchResult } from './select.const';

export function mapRequestLogToResponseDto(request: GetRequestLogFetchResult): RequestLogResponseDto {
  return {
    id: request.id,
    createdAt: new Date(`${request.created_at} UTC`).toISOString(),
    url: request.url,
    urlPattern: request.url_pattern,
    method: request.method,
    statusCode: request.status_code,
    path: request.path,
    hostname: request.hostname,
    // ClickHouse stores '' for a request without a transaction or a secret key; the response says null.
    transactionId: request.transaction_id || null,
    apiKeyLast4: request.api_key_last4 || null,
    ip: request.ip,
    userAgent: request.user_agent,
    requestBody: request.request_body,
    responseBody: request.response_body,
    userId: request.user_id,
    organizationId: request.organization_id,
    environmentId: request.environment_id,
    authType: request.auth_type,
    durationMs: request.duration_ms,
    source: request.source as RequestLogSource,
  };
}

export function mapTraceToResponseDto({
  id,
  createdAt,
  eventType,
  title,
  message,
  rawData,
  status,
  entityType,
  entityId,
  organizationId,
  environmentId,
  userId,
  externalSubscriberId,
  subscriberId,
}: {
  id: string;
  createdAt: Date;
  eventType: string;
  title: string;
  message: string;
  rawData: string;
  status: string;
  entityType: string;
  entityId: string;
  organizationId: string;
  environmentId: string;
  userId: string;
  externalSubscriberId: string;
  subscriberId: string;
}): TraceResponseDto {
  return {
    id,
    createdAt: new Date(`${createdAt} UTC`).toISOString(),
    eventType,
    title,
    message,
    rawData,
    status,
    entityType,
    entityId,
    organizationId,
    environmentId,
    userId,
    externalSubscriberId,
    subscriberId,
  };
}
