import type { Breadcrumb, ErrorEvent } from '@sentry/node';
// Not the logging barrel: the apps load this file before Sentry and OpenTelemetry start, so it mustn't load pino.
import { getUrlOrigin, maskPersonalText, maskRequestUrl, redactSensitiveFields } from '../logging/masking';

/** The request headers a Sentry event keeps. The others carry credentials, cookies, signatures or addresses. */
const KEPT_REQUEST_HEADERS: ReadonlySet<string> = new Set([
  'content-type',
  'content-length',
  'user-agent',
  'host',
  'origin',
  'cf-ray',
  'x-amzn-trace-id',
]);

/**
 * A Sentry event without customer data, for `beforeSend` in each app's `instrument.ts`. Sentry attaches the request an
 * error happened in, with every header (the `Authorization` API key and cookies), the query and the body: the event
 * keeps the method, the URL without its query, and the headers above. Messages and the transaction are masked like log
 * messages, and the tags, extra data, contexts, user and breadcrumbs are redacted like logged objects.
 */
export function scrubSentryEvent(event: ErrorEvent): ErrorEvent {
  const { request } = event;
  if (request) {
    event.request = {
      method: request.method,
      url: request.url === undefined ? undefined : maskRequestUrl(request.url),
      headers: Object.fromEntries(
        Object.entries(request.headers ?? {}).filter(([name]) => KEPT_REQUEST_HEADERS.has(name.toLowerCase()))
      ),
    };
  }

  for (const exception of event.exception?.values ?? []) {
    exception.value = exception.value === undefined ? undefined : maskPersonalText(exception.value);
  }

  event.message = event.message === undefined ? undefined : maskPersonalText(event.message);
  // `METHOD /path` with the raw path, when the error is thrown before a route sets the route's pattern.
  event.transaction = event.transaction === undefined ? undefined : maskRequestUrl(event.transaction);
  event.tags = redact(event.tags);
  event.extra = redact(event.extra);
  event.contexts = redact(event.contexts);
  event.user = redact(event.user);
  event.breadcrumbs = event.breadcrumbs?.map(scrubSentryBreadcrumb);

  return event;
}

/**
 * A breadcrumb without customer data, for `beforeBreadcrumb`. An `http` breadcrumb is a call the app made, to a
 * provider or a customer's endpoint, whose path can be the credential (a Slack or Discord webhook URL): it keeps the
 * origin only.
 */
export function scrubSentryBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb {
  const { data } = breadcrumb;
  const url = typeof data?.url === 'string' && breadcrumb.category === 'http' ? getUrlOrigin(data.url) : undefined;

  return {
    ...breadcrumb,
    message: breadcrumb.message === undefined ? undefined : maskPersonalText(breadcrumb.message),
    data:
      data && redact(url === undefined ? data : { ...data, url, 'http.query': undefined, 'http.fragment': undefined }),
  };
}

function redact<T extends object>(value: T | undefined): T | undefined {
  return value && (redactSensitiveFields(value) as T);
}
