import type { IncomingMessage, ServerResponse } from 'node:http';
import { CREDENTIAL_PATH, CREDENTIAL_PATH_REPLACEMENT, PinoLogger } from '@novu/application-generic';
import { env } from '../../../config/env';
import { normalizeRoutePath } from '../../auth/api-key-revocation/api-key-revocation.policy';
import { addNewRelicRequestAttributes } from '../../auth/services/passport/newrelic.util';
import { getApiKeyLast4 } from '../utils/api-key-last4';
import { getLoggableAuthScheme } from '../utils/auth-scheme';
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

const MAX_HEADER_LENGTH = 256;
const MAX_PATH_LENGTH = 256;
/*
 * Route params that carry a credential, such as `:token` on the MCP connect redirect and `:deviceCode` on the CLI
 * sign-in. The path keeps their name instead of their value. Matched on the name, so a new param like `:inviteToken`
 * is covered without a change here.
 */
const SECRET_PARAM_NAME = /token|code|secret|password|signature/i;
const MAX_QUERY_LENGTH = 256;
const FILTERED_VALUE = '[filtered]';
/*
 * The query string is logged pair by pair, in the order and encoding it was sent, but only names the API defines are
 * written out. Text the caller chose never is, whatever it looks like:
 *
 *   sent                                   logged                   because
 *   limit=10                               limit=10                 `limit` is in LOGGED_QUERY_PARAMS
 *   tags[]=a                               tags[]=a                 `tags` is listed, the `[]` or `[n]` is ignored
 *   email=jane@acme.com                    email=[filtered]         `email` is in QUERY_PARAMS_WITH_FILTERED_VALUES
 *   t=act_9f2c                             t=[filtered]             so is `t`, the token on the email action previews
 *   eyJhbGciOiJIUzI1NiJ9.e30.c2ln          [filtered]               a JWT sent as a key is on neither list
 *   0123456789abcdef0123456789abc4f2=1     [filtered]=[filtered]    nor is a secret key
 *   subscriberID=sub-1                     [filtered]=[filtered]    nor a misspelled param, the price of the rule
 *   %E0%A4%A=1                             [filtered]=[filtered]    nor a key that does not decode
 *
 * Lists of names, because no rule about what a key looks like can catch a secret: a JWT or a hex key is made only of
 * letters, digits, `-`, `_` and `.`, like a param name, and its length tells nothing either. A value is logged only
 * when its param is listed, not left out when its name sounds secret, because credentials and personal data ride on
 * names like `t`, `sig`, `state` and `email`.
 *
 * A param missing from both lists is logged as `[filtered]`, which loses detail but never leaks. Add a new param to
 * the list it belongs to.
 */

// Params whose value is logged: paging, sorting, flags, enums, dates and ids.
const LOGGED_QUERY_PARAMS: ReadonlySet<string> = new Set([
  // Paging and sorting
  'limit',
  'offset',
  'page',
  'after',
  'before',
  'cursor',
  'nextPage',
  'includeCursor',
  'orderBy',
  'orderDirection',
  'wait',
  // Flags and enums
  'admin_consent',
  'checks',
  'extension',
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

// Params whose name is logged and whose value is not, because it carries a credential, personal data or free text.
const QUERY_PARAMS_WITH_FILTERED_VALUES: ReadonlySet<string> = new Set([
  /*
   * Credentials: the action token on the email action previews, URL signatures, OAuth callbacks, and the id that
   * proves which computer holds an Agent Inbox listen lease
   */
  't',
  'sig',
  'exp',
  'token',
  'code',
  'state',
  'iss',
  'tenant',
  'hmacHash',
  'key',
  'computerId',
  // Personal data: subscriber profile filters, recipients and addresses
  'email',
  'emails',
  'phone',
  'name',
  'to',
  'handle',
  'ip',
  'senders',
  // Free text and payloads
  'search',
  'query',
  'filter',
  'filters',
  'data',
  'payload',
  'description',
  'endpoint',
  'urlPattern',
  'error',
  'error_description',
  'src',
  '__source',
]);

// The `[]` or `[n]` an array param ends with, as in `tags[]=a` or `statuses[0]=sent`.
const ARRAY_PARAM_SUFFIX = /\[\d*\]$/;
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

/*
 * Routes Novu's own services call so often that a line per successful call only adds volume. A failed or aborted call
 * still gets its line. The socket worker reads the subscriber tokens requirement on most connections.
 */
const ROUTES_LOGGED_ON_FAILURE_ONLY: ReadonlySet<string> = new Set(['/v1/internal/subscriber-tokens-requirement']);

/**
 * What one access line says about a request: who called which path, from where, and how it ended. Only the fields
 * listed here are logged. The query string keeps only the names and values the API defines. The body and every other
 * header stay out, because they carry tokens and signatures.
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
    authScheme: authScheme && getLoggableAuthScheme(authScheme),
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
 * Writes one access line per request when the response closes, except on the routes left out above, and marks the
 * request's New Relic transaction with its caller. A middleware and not an interceptor, because interceptors never run
 * when a guard rejects the request or no route matches.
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
      if (DISABLED_VALUES.has(env.IS_API_ACCESS_LOG_ENABLED ?? '')) {
        return;
      }

      const line = buildAccessLog(req, res, { clientIp, responseTime: Date.now() - startedAt });

      if (line.route !== undefined && INTERNAL_BRIDGE_ROUTES.has(line.route)) {
        return;
      }

      const succeeded = line.statusCode < 400 && !line.aborted;

      if (succeeded && line.route !== undefined && ROUTES_LOGGED_ON_FAILURE_ONLY.has(line.route)) {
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

  /*
   * nestjs-pino mounts its middleware on the catch-all `/{*path}`, so a request no controller answered has that route.
   * There is no route to mask by (a GET on the POST-only CLI poll route, or a body the parser rejected), so the
   * credential routes are masked by pattern, as the logger masks every request's path.
   */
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
 * The query string with every name and value the API does not define replaced by `[filtered]`, as the comment on
 * `LOGGED_QUERY_PARAMS` shows. Not re-encoded, which would turn `[filtered]` into `%5Bfiltered%5D`.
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

  if (LOGGED_QUERY_PARAMS.has(name)) {
    return pair;
  }

  if (QUERY_PARAMS_WITH_FILTERED_VALUES.has(name)) {
    return separator === -1 ? key : `${key}=${FILTERED_VALUE}`;
  }

  // Not a name the API defines, so the key may itself be a secret or personal data.
  return separator === -1 ? FILTERED_VALUE : `${FILTERED_VALUE}=${FILTERED_VALUE}`;
}

/** The param a query key names: decoded, without the suffix of an array param. */
function getQueryParamName(key: string): string {
  try {
    return decodeURIComponent(key).replace(ARRAY_PARAM_SUFFIX, '');
  } catch {
    // Malformed percent-encoding. An empty name is on neither list, so the key is filtered.
    return '';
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
