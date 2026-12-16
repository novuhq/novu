import type { SubscriberTokenErrorEnum } from '@novu/application-generic';
import type { EnvironmentTypeEnum, SubscriberSessionAuthMethodEnum } from '@novu/shared';

/**
 * What a route adds to its own access line, for routes no guard puts a session on. Closed on purpose: every key is
 * safe to log, so a route can't put a token, a hash or a subscriber's profile on the line through it.
 */
export type AccessLogFacts = {
  organizationId?: string;
  environmentId?: string;
  environmentType?: EnvironmentTypeEnum;
  subscriberAuthMethod?: SubscriberSessionAuthMethodEnum;
  /** The SDK that called, `@novu/<name>@<x.y.z>`, or a fallback label when it didn't say. */
  sdk?: string;
  subscriberTokenError?: SubscriberTokenErrorEnum;
};

/** A request a route can add access-line facts to. */
export type WithAccessLogFacts = { accessLogFacts?: AccessLogFacts };
