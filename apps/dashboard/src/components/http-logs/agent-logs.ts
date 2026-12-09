import { RequestLog, RequestLogSource } from '../../types/logs';
import { FILTER_PARAMS } from './logs-url-params';

/** The route of the agent platform API proxy (`ctx.platformApi`); its rows carry the platform's answer. */
export const PLATFORM_API_URL_PATTERN = '/v1/agents/:identifier/integrations/:integrationIdentifier/platform-api';

/** Platform error codes are short snake_case words (Slack `cannot_unfurl_url`); anything else is not shown. */
const PLATFORM_ERROR_CODE = /^[a-z0-9_,]{1,100}$/;

export function isPlatformApiLog(log: Pick<RequestLog, 'urlPattern'>): boolean {
  return log.urlPattern === PLATFORM_API_URL_PATTERN;
}

/** A webhook from a chat platform, or a call the agent made back to the platform through Novu. */
export function isAgentLog(log: Pick<RequestLog, 'source' | 'urlPattern'>): boolean {
  return log.source === RequestLogSource.AGENT_WEBHOOK || isPlatformApiLog(log);
}

function parseResponse(log: Pick<RequestLog, 'responseBody'>): Record<string, unknown> | undefined {
  try {
    const parsed = JSON.parse(log.responseBody);

    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The platform's own error code from a platform API row's response (`{ status, headers, body }`), such as Slack's
 * `cannot_unfurl_url` inside an HTTP 200. Read from the text when the body was cut and no longer parses.
 */
export function platformErrorOf(log: Pick<RequestLog, 'urlPattern' | 'responseBody'>): string | undefined {
  if (!isPlatformApiLog(log) || !log.responseBody) return undefined;

  const parsed = parseResponse(log);
  const platformBody = parsed?.body;
  const error =
    platformBody && typeof platformBody === 'object'
      ? (platformBody as Record<string, unknown>).error
      : /"body":\{.*?"error":"([a-z0-9_,]{1,100})"/.exec(log.responseBody)?.[1];

  return typeof error === 'string' && PLATFORM_ERROR_CODE.test(error) ? error : undefined;
}

/**
 * The status Novu answered the caller with. A platform API row is listed with the platform's outcome (424 for
 * `ok: false`, 429, 502), while Novu answered 200 with the platform's answer inside; Novu's own errors are stored as
 * `{ statusCode, message }`.
 */
export function novuStatusOf(log: Pick<RequestLog, 'statusCode' | 'urlPattern' | 'responseBody'>): number {
  if (!isPlatformApiLog(log)) return log.statusCode;

  const parsed = parseResponse(log);
  if (typeof parsed?.statusCode === 'number') return parsed.statusCode;

  return parsed || log.responseBody.includes('"body"') ? 200 : log.statusCode;
}

/** The search that lists every request sharing this one's transaction id: the webhook and the calls it led to. */
export function relatedRequestsSearch(log: Pick<RequestLog, 'id' | 'transactionId'>, current: URLSearchParams): string {
  const params = new URLSearchParams(current);

  for (const param of FILTER_PARAMS) {
    if (param !== 'dateRange') params.delete(param);
  }

  params.delete('page');
  params.set('transactionId', log.transactionId ?? '');
  params.set('selectedLogId', log.id);

  return `?${params.toString()}`;
}
