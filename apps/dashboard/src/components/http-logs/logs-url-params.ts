import { toApiKeyLast4, toApiKeyLast4Filter } from './api-key-ending';

export interface LogsFilters {
  status: string[];
  transactionId: string;
  endpoint: string; // Part of the route pattern, such as '/v1/subscribers'
  /**
   * One exact route pattern. Only links set it, such as the Copilot's Activity results (`get_trigger_requests`); the
   * endpoint filter shows it, and a typed endpoint replaces it.
   */
  urlPattern: string;
  method: string; // One of REQUEST_METHODS
  apiKeyLast4: string;
  dateRange: string; // Period such as '7d'; the URL's when the plan allows it, otherwise the longest one it allows
  source: string; // Request origin ('http' | 'inbound_email' | 'agent_webhook'); empty means all sources, as when the filter is off
}

/** The methods the requests API filters by; it rejects any other. */
export const REQUEST_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

/** The filters kept in the URL as one trimmed value under their own name; an empty one is left out. */
export const VALUE_FILTER_PARAMS = [
  'transactionId',
  'endpoint',
  'urlPattern',
  'method',
  'apiKeyLast4',
  'source',
] as const satisfies readonly (keyof LogsFilters)[];

/** Every filter param, and `createdGte`: a timestamp the period replaced, which older links still carry. */
export const FILTER_PARAMS = ['status', ...VALUE_FILTER_PARAMS, 'dateRange', 'createdGte'];

/** The characters and length the requests API accepts in a route, as `GetRequestsDto` (get-requests.dto.ts) checks. */
const ROUTE_CHARACTERS = /^[a-zA-Z0-9\-._~:/?#[\]@!$&"()*+,;=%]*$/;
const ROUTE_MAX_LENGTH = 500;

/** The route typed text filters by, as `endpoint` or `urlPattern`: itself when the API accepts it, none otherwise. */
export function toRouteFilter(text: string): string {
  const route = text.trim();

  return route.length <= ROUTE_MAX_LENGTH && ROUTE_CHARACTERS.test(route) ? route : '';
}

function toRequestMethod(value: string): string {
  const method = value.toUpperCase();

  return REQUEST_METHODS.includes(method) ? method : '';
}

/**
 * The filters a URL holds, except the period, which depends on the plan. A link can hold anything, so a route, method
 * or key ending the API would reject reads as none rather than failing the table.
 */
export function readLogsFilters(
  searchParams: URLSearchParams,
  { isSourceFilterEnabled }: { isSourceFilterEnabled: boolean }
): Omit<LogsFilters, 'dateRange'> {
  const readValue = (param: (typeof VALUE_FILTER_PARAMS)[number]) => searchParams.get(param)?.trim() ?? '';

  return {
    status: searchParams.getAll('status'),
    transactionId: readValue('transactionId'),
    endpoint: toRouteFilter(readValue('endpoint')),
    urlPattern: toRouteFilter(readValue('urlPattern')),
    method: toRequestMethod(readValue('method')),
    apiKeyLast4: toApiKeyLast4Filter(toApiKeyLast4(readValue('apiKeyLast4'))),
    source: isSourceFilterEnabled ? readValue('source') : '',
  };
}

/** Writes the filters given into the URL params and keeps the others; one given as empty or undefined is removed. */
export function writeFilterChanges(params: URLSearchParams, changes: Partial<LogsFilters>): void {
  if ('status' in changes) {
    params.delete('status');

    for (const status of changes.status ?? []) {
      params.append('status', status);
    }
  }

  for (const param of [...VALUE_FILTER_PARAMS, 'dateRange'] as const) {
    if (!(param in changes)) continue;

    const value = changes[param]?.trim();

    if (value) {
      params.set(param, value);
    } else {
      params.delete(param);
    }
  }

  // A typed endpoint replaces the exact route a link set.
  if ('endpoint' in changes) {
    params.delete('urlPattern');
  }

  params.delete('createdGte');
}

/** The Type filter's options: HTTP always, then each other source whose flag is on. */
export function getSourceOptions({
  isInboundLogsEnabled,
  isAgentWebhookLogsEnabled,
}: {
  isInboundLogsEnabled: boolean;
  isAgentWebhookLogsEnabled: boolean;
}) {
  return [
    { label: 'HTTP', value: 'http' },
    ...(isInboundLogsEnabled ? [{ label: 'Inbound email', value: 'inbound_email' }] : []),
    ...(isAgentWebhookLogsEnabled ? [{ label: 'Agent webhooks', value: 'agent_webhook' }] : []),
  ];
}
