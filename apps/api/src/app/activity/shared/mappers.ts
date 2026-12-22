import { RedactionNoteDto, RequestLogSource } from '@novu/application-generic';
import { SensitiveFieldMatcher } from '@novu/shared';
import { listFilteredFields, listFilteredUrlParameters, toFilteredNote } from '../../shared/utils/filtered-fields';
import { listFilteredErrorFields } from '../../shared/utils/mappers';
import { TraceResponseDto } from '../dtos/get-request.response.dto';
import { RequestLogResponseDto } from '../dtos/get-requests.response.dto';
import { GetRequestLogFetchResult } from './select.const';

/** `matcher` holds the organization's current sensitive fields, for the note of what Filter replaced. */
export function mapRequestLogToResponseDto(
  request: GetRequestLogFetchResult,
  matcher?: SensitiveFieldMatcher
): RequestLogResponseDto {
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
    redaction: matcher && getFilteredNote(request, matcher),
  };
}

/** The values Filter replaced in the request's bodies and URL query (see `RequestLogResponseDto.redaction`). */
function getFilteredNote(
  request: GetRequestLogFetchResult,
  matcher: SensitiveFieldMatcher
): RedactionNoteDto | undefined {
  return toFilteredNote([
    ...listFilteredFields({ requestBody: request.request_body, responseBody: request.response_body }, matcher),
    ...listFilteredErrorFields('responseBody', request.response_body, matcher),
    ...listFilteredUrlParameters(request.url, request.url_pattern, matcher),
  ]);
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
