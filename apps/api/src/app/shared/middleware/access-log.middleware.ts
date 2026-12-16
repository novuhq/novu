import type { IncomingMessage, ServerResponse } from 'node:http';
import { PinoLogger } from '@novu/application-generic';
import { ApiAuthSchemeEnum, NONE_AUTH_SCHEME } from '@novu/shared';
import { normalizeRoutePath } from '../../auth/api-key-revocation/api-key-revocation.policy';
import { addNewRelicRequestAttributes } from '../../auth/services/passport/newrelic.util';
import { getApiKeyLast4 } from '../utils/api-key-last4';
import { getClientIp } from '../utils/client-ip';
import type { WithAccessLogFacts } from './access-log-facts';

/** The request as the guards leave it: the session on `user`, and the first word of `Authorization` on `authScheme`. */
type AccessLogRequest = IncomingMessage &
  WithAccessLogFacts & {
    authScheme?: string;
    originalUrl?: string;
    route?: { path?: unknown };
    user?: {
      _id?: string;
      organizationId?: string;
      environmentId?: string;
      subscriberId?: string;
      scheme?: string;
    };
  };

export const ACCESS_LOG_MESSAGE = 'request completed';

const KNOWN_AUTH_SCHEMES: ReadonlySet<string> = new Set([...Object.values(ApiAuthSchemeEnum), NONE_AUTH_SCHEME]);
const UNKNOWN_AUTH_SCHEME = 'unknown';
const MAX_HEADER_LENGTH = 256;
const MAX_PATH_LENGTH = 256;
/*
 * Route params that carry a credential, such as `:token` on the MCP connect redirect and `:deviceCode` on the CLI
 * sign-in. The path keeps their name instead of their value. Matched on the name, so a new param like `:inviteToken`
 * is covered without a change here.
 */
const SECRET_PARAM_NAME = /token|code|secret|password|signature/i;
/*
 * The credential routes again, for a request no controller answered, where there is no route to mask by: a GET on the
 * POST-only CLI poll route, or a body the parser rejected. The same pattern as the New Relic obfuscation in the API
 * Dockerfile.
 */
const CREDENTIAL_PATH = /(\/agents\/mcp\/r\/|\/cli\/device-sessions\/)[^/]+/i;
const CREDENTIAL_PATH_REPLACEMENT = '$1:secret';
const MAX_QUERY_LENGTH = 256;
const FILTERED_VALUE = '[filtered]';
/*
 * The query params whose values the line keeps. Every other value becomes `[filtered]`. An allowlist and not a list of
 * credential names, because a credential or personal data rides on names like `t`, `sig`, `state` and `email`.
 */
const LOGGED_QUERY_PARAMS: ReadonlySet<string> = new Set([
  // Paging and sorting
  'limit',
  'offset',
  'page',
  'after',
  'before',
  'cursor',
  'includeCursor',
  'orderBy',
  'orderDirection',
  'wait',
  // Flags and enums
  'seen',
  'read',
  'archived',
  'snoozed',
  'channel',
  'channels',
  'severity',
  'status',
  'statuses',
  'statusCodes',
  'method',
  'tab',
  'type',
  'reportType',
  'include',
  'locale',
  'criticality',
  'connectionMode',
  'promoted',
  'source',
  'sources',
  'actions',
  'actorTypes',
  'days',
  'host',
  'includeInactiveChannels',
  'includeTopics',
  'refresh',
  'failIfExists',
  'deleteFromProvider',
  // Dates
  'createdGte',
  'createdLte',
  'createdAtGte',
  'createdAtLte',
  'createdAfter',
  'occurredGte',
  'occurredLte',
  // Ids, which the path logs too
  'subscriberId',
  'subscriberIds',
  'transactionId',
  'transactionIds',
  'workflowId',
  'workflowIds',
  'environmentId',
  'environmentIds',
  'organizationId',
  'integrationIdentifier',
  'agentIdentifier',
  'agentId',
  'topicKey',
  'feedIdentifier',
  'feedId',
  'notificationId',
  'providerId',
  'provider',
  'identifier',
  'id',
  'subscriptionId',
  'resourceId',
  'connectionIdentifier',
  'templates',
  'tags',
  'contextKeys',
  'actorIds',
  'apiKeyLast4',
]);
// A param name, with the `[]` or `[n]` of an array param. Any other key is filtered, such as an email or JSON sent as one.
const QUERY_PARAM_NAME = /^([\w.-]+)(\[\d*\])?$/;
// Every value the environment validation reads as false.
const DISABLED_VALUES: ReadonlySet<string> = new Set(['false', 'f', 'no', 'off', '0']);

/*
 * Load balancer and uptime probes, which the middleware leaves alone: no line and no New Relic attributes. They name
 * no caller, and Terminus logs a failed check itself.
 */
const HEALTH_CHECK_PATH = '/v1/health-check';

/*
 * The internal bridge that serves Novu's own workflows and agents, and its deprecated alias. Novu's worker calls it
 * itself, so its lines would only add volume. Decided on the matched route when the response closes.
 */
const INTERNAL_BRIDGE_ROUTES: ReadonlySet<string> = new Set(['/v1/bridge/novu', '/v1/novu/bridge']);

/**
 * What one access line says about a request: who called which path, from where, and how it ended. Only the fields
 * listed here are logged. The query string keeps only the values of known params. The body and every other header
 * stay out, because they carry tokens and signatures.
 */
export function buildAccessLog(
  req: AccessLogRequest,
  res: ServerResponse,
  { clientIp, responseTime }: { clientIp: string | undefined; responseTime: number }
) {
  const { user, accessLogFacts } = req;
  const authScheme = req.authScheme ?? user?.scheme;
  const route = getRoute(req);

  return {
    method: req.method,
    route,
    path: getPath(req, route),
    query: getQuery(req),
    statusCode: res.statusCode,
    responseTime,
    // The caller hung up before the response went out, so the status code is not what they saw.
    aborted: res.writableEnded ? undefined : true,
    clientIp,
    cfRay: getHeader(req, 'cf-ray'),
    country: getHeader(req, 'cf-ipcountry'),
    userAgent: getHeader(req, 'user-agent'),
    origin: getHeader(req, 'origin'),
    // Joins this line to a retried call, the caller's Sentry span, and the AWS load balancer trace.
    idempotencyKey: getHeader(req, 'idempotency-key'),
    sentryTrace: getHeader(req, 'sentry-trace'),
    amznTraceId: getHeader(req, 'x-amzn-trace-id'),
    // The guards keep the first word of the header, which is the whole key when a client leaves out `ApiKey `.
    authScheme: authScheme && (KNOWN_AUTH_SCHEMES.has(authScheme) ? authScheme : UNKNOWN_AUTH_SCHEME),
    organizationId: user?.organizationId || accessLogFacts?.organizationId,
    environmentId: user?.environmentId || accessLogFacts?.environmentId,
    // On an Inbox session `_id` is a subscriber.
    userId: user?.subscriberId ? undefined : user?._id,
    apiKeyLast4: getApiKeyLast4(req),
    ...(accessLogFacts && {
      environmentType: accessLogFacts.environmentType,
      subscriberAuthMethod: accessLogFacts.subscriberAuthMethod,
      sdk: accessLogFacts.sdk,
      subscriberTokenError: accessLogFacts.subscriberTokenError,
    }),
  };
}

/**
 * Writes one access line per request when the response closes, whatever its status, and marks the request's New Relic
 * transaction with its caller. A middleware and not an interceptor, because interceptors never run when a guard
 * rejects the request or no route matches.
 *
 * The line goes to the root logger. The request logger would add the `req` object, which holds every header except
 * `authorization`, and the query string.
 */
export function accessLogMiddleware(req: AccessLogRequest, res: ServerResponse, next: () => void) {
  if (isHealthCheck(req)) {
    next();

    return;
  }

  const startedAt = Date.now();
  // Read once, now: the signature on an Agent Inbox visitor's IP can be too old by the time a long response closes.
  const clientIp = getClientIp(req);

  // Added now because the transaction may be over when the response closes.
  addNewRelicRequestAttributes({
    clientIp,
    country: getHeader(req, 'cf-ipcountry'),
    apiKeyLast4: getApiKeyLast4(req),
  });

  res.once('close', () => {
    try {
      if (DISABLED_VALUES.has(process.env.IS_API_ACCESS_LOG_ENABLED ?? '')) {
        return;
      }

      const line = buildAccessLog(req, res, { clientIp, responseTime: Date.now() - startedAt });

      if (line.route !== undefined && INTERNAL_BRIDGE_ROUTES.has(line.route)) {
        return;
      }

      PinoLogger.root.info(line, ACCESS_LOG_MESSAGE);
    } catch {
      // swallow – an error thrown from this listener would take the process down
    }
  });

  next();
}

/** The matched route pattern, such as `/v1/environments/:environmentId`. */
function getRoute(req: AccessLogRequest): string | undefined {
  const path = req.route?.path;

  return typeof path === 'string' ? normalizeRoutePath(path) : undefined;
}

/**
 * The path that was called, without its query string. On a matched route it drops the API context path like the
 * route does, and a param named like a credential keeps its `:name`. A request no controller answered keeps its path
 * as sent, which is what a scanner probed.
 */
function getPath(req: AccessLogRequest, route: string | undefined): string | undefined {
  const path = (req.originalUrl ?? req.url)?.split('?')[0];

  if (!path) {
    return undefined;
  }

  // nestjs-pino mounts its middleware on the catch-all `/{*path}`, so a request no controller answered has that route.
  if (route === undefined || route.includes('*')) {
    return path.replace(CREDENTIAL_PATH, CREDENTIAL_PATH_REPLACEMENT).slice(0, MAX_PATH_LENGTH);
  }

  return maskSecretParams(normalizeRoutePath(path), route).slice(0, MAX_PATH_LENGTH);
}

function maskSecretParams(path: string, route: string): string {
  const routeSegments = route.split('/');

  if (!routeSegments.some(isSecretParam)) {
    return path;
  }

  const pathSegments = path.split('/');

  // Without one path segment per route segment the secret can't be found, so only the route is safe to log.
  if (pathSegments.length !== routeSegments.length) {
    return route;
  }

  return pathSegments
    .map((segment, index) => (isSecretParam(routeSegments[index]) ? routeSegments[index] : segment))
    .join('/');
}

function isSecretParam(routeSegment: string): boolean {
  return routeSegment.startsWith(':') && SECRET_PARAM_NAME.test(routeSegment);
}

/**
 * The query string in the order and encoding it was sent, with each value `[filtered]` unless its param is in
 * `LOGGED_QUERY_PARAMS`. Not re-encoded, which would turn `[filtered]` into `%5Bfiltered%5D`.
 */
function getQuery(req: AccessLogRequest): string | undefined {
  const url = req.originalUrl ?? req.url;
  const start = url?.indexOf('?') ?? -1;

  if (!url || start === -1) {
    return undefined;
  }

  const pairs = url
    .slice(start + 1)
    .split('&')
    .filter(Boolean)
    .map(filterQueryPair);

  return pairs.length ? pairs.join('&').slice(0, MAX_QUERY_LENGTH) : undefined;
}

function filterQueryPair(pair: string): string {
  const separator = pair.indexOf('=');
  const key = separator === -1 ? pair : pair.slice(0, separator);
  const name = getQueryParamName(key);

  if (name === undefined) {
    return separator === -1 ? FILTERED_VALUE : `${FILTERED_VALUE}=${FILTERED_VALUE}`;
  }

  if (separator === -1 || LOGGED_QUERY_PARAMS.has(name)) {
    return pair;
  }

  return `${key}=${FILTERED_VALUE}`;
}

/** The param a query key names, without its array suffix. Undefined for a key that is not shaped like a name. */
function getQueryParamName(key: string): string | undefined {
  try {
    return QUERY_PARAM_NAME.exec(decodeURIComponent(key))?.[1];
  } catch {
    // Malformed percent-encoding
    return undefined;
  }
}

/**
 * Decided on the path, because no route is matched yet when the request arrives. Only a GET or HEAD on that path
 * matches (Express answers HEAD with the GET handler), with or without the API context path in front.
 */
function isHealthCheck(req: AccessLogRequest): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return false;
  }

  const path = req.url?.split('?')[0];

  return path !== undefined && normalizeRoutePath(path) === HEALTH_CHECK_PATH;
}

/** A header value, cut short because the caller writes it. */
function getHeader(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];

  return typeof value === 'string' ? value.slice(0, MAX_HEADER_LENGTH) : undefined;
}
