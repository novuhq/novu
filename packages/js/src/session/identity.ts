import type { Context, ContextValue, NovuOptions, Subscriber } from '../types';
import { buildSubscriber } from '../utils/build-subscriber';
import { type ContextIds, fromTokenEndpoint, type GetToken, withTimeout } from './token-source';

export type SubscriberIdentity = {
  kind: 'subscriber';
  applicationIdentifier: string;
  subscriber: Subscriber;
  subscriberHash?: string;
  context?: Context;
  contextHash?: string;
};

export type TokenIdentity = {
  kind: 'token';
  applicationIdentifier: string;
  getToken: GetToken;
  initialToken?: string;
  context?: ContextIds;
};

export type SessionIdentity = SubscriberIdentity | TokenIdentity;

function ignoredIdentityWarning(options: NovuOptions, subscriber: Subscriber): string[] {
  const ignored = [
    subscriber.subscriberId && (options.subscriber ? 'subscriber' : 'subscriberId'),
    options.subscriberHash && 'subscriberHash',
    options.contextHash && 'contextHash',
  ].filter((prop): prop is string => Boolean(prop));
  if (!ignored.length) {
    return [];
  }
  const hashNote =
    options.subscriberHash || options.contextHash
      ? ' The token is preferred over HMAC hashes, so you can remove them.'
      : '';

  return [
    `[Novu] ${ignored.join(', ')} ${ignored.length > 1 ? 'are' : 'is'} ignored because a token source ` +
      `(tokenEndpoint or getToken) is set: the token decides who the user is.${hashNote}`,
  ];
}

/** A context value's id: the string itself or its `id`. Null values and empty ids have none. */
function contextIdOf(value: ContextValue | null | undefined): string | undefined {
  return (typeof value === 'string' ? value : value?.id) || undefined;
}

function toContextIds(context: Context | undefined): ContextIds | undefined {
  const entries = Object.entries(context ?? {}).flatMap(([type, value]) => {
    const id = contextIdOf(value);

    return id ? [[type, id] as const] : [];
  });

  return entries.length ? Object.fromEntries(entries) : undefined;
}

function contextDataWarning(context: Context | undefined): string[] {
  const withData = Object.values(context ?? {}).some(
    (value) => contextIdOf(value) && typeof value === 'object' && value?.data
  );

  return withData
    ? [
        '[Novu] context data is ignored with a token source: only the ids are sent, and your token route signs the data.',
      ]
    : [];
}

function unsignedSubscriberWarning(options: NovuOptions, subscriber: Subscriber): string[] {
  if (!options.applicationIdentifier || !subscriber.subscriberId || options.subscriberHash) {
    return [];
  }

  return [
    '[Novu] No subscriberHash is set, so anyone who knows the subscriberId can open this Inbox as that ' +
      'subscriber. Compute subscriberHash on your backend, or use tokenEndpoint (or getToken) where signed ' +
      'subscriber tokens are enabled.',
  ];
}

function resolveTokenSource({ getToken, tokenEndpoint }: NovuOptions): GetToken | undefined {
  if (getToken) {
    return withTimeout(async (request) => getToken(request), 'getToken');
  }

  return tokenEndpoint
    ? withTimeout(fromTokenEndpoint(tokenEndpoint), `The token endpoint ${tokenEndpoint}`)
    : undefined;
}

export function resolveSessionIdentity(options: NovuOptions): { identity: SessionIdentity; warnings: string[] } {
  const subscriber = buildSubscriber({ subscriberId: options.subscriberId, subscriber: options.subscriber });
  const applicationIdentifier = options.applicationIdentifier ?? '';
  const getToken = resolveTokenSource(options);

  if (getToken) {
    return {
      identity: {
        kind: 'token',
        applicationIdentifier,
        getToken,
        initialToken: options.initialToken,
        context: toContextIds(options.context),
      },
      warnings: [...ignoredIdentityWarning(options, subscriber), ...contextDataWarning(options.context)],
    };
  }

  return {
    identity: {
      kind: 'subscriber',
      applicationIdentifier,
      subscriber,
      subscriberHash: options.subscriberHash,
      context: options.context,
      contextHash: options.contextHash,
    },
    warnings: unsignedSubscriberWarning(options, subscriber),
  };
}

const printedWarnings = new Set<string>();

export function warnOnce(message: string): void {
  if (printedWarnings.has(message)) {
    return;
  }
  printedWarnings.add(message);
  console.warn(message);
}
