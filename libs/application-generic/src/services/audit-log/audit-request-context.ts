import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { AuditRequestOrigin, AuditSourceEnum, UserSessionData } from '@novu/shared';
import type { AuditActorInput, AuditRequestFacts } from './audit-log.types';

/** The parts of an API request the audit log reads, and only once a change is recorded. */
export type AuditRequest = {
  headers: Record<string, string | string[] | undefined>;
  user?: UserSessionData;
  authScheme?: string;
};

type RequestStore = { kind: 'request'; request: AuditRequest; getClientIp: () => string | undefined };

type AuditRequestStore =
  | RequestStore
  | { kind: 'actor'; actor: AuditActorInput; source: AuditSourceEnum; origin?: RequestStore };

const API_KEY_PREFIX = 'ApiKey ';
/** Shorter values aren't keys, and their last characters would give most of them away. */
const MIN_API_KEY_LENGTH = 16;
const MAX_HEADER_LENGTH = 256;

const storage = new AsyncLocalStorage<AuditRequestStore>();

/** Set inside code whose changes belong to one action recorded around it. Kept apart, so a request's facts stay. */
const muted = new AsyncLocalStorage<true>();

/**
 * Runs the rest of an API request with the request within reach of the audit log. Nothing is read from it
 * until a change is recorded, so a request that changes nothing pays only for the context.
 */
export function runWithAuditRequest<T>(
  request: AuditRequest,
  getClientIp: () => string | undefined,
  callback: () => T
): T {
  return storage.run({ kind: 'request', request, getClientIp }, callback);
}

/**
 * Runs `callback` as if `origin` were the request it handles: for a call Novu makes to itself for a person, such as a
 * turn of Novu's own agents, whose IP address and browser are Novu's own. Changes are recorded with the person's IP
 * address and browser instead, or with none when the call doesn't name them.
 */
export function runWithAuditRequestOrigin<T>(origin: AuditRequestOrigin, callback: () => T): T {
  const request: AuditRequest = { headers: origin.userAgent ? { 'user-agent': origin.userAgent } : {} };

  return storage.run({ kind: 'request', request, getClientIp: () => origin.ip }, callback);
}

/**
 * The IP address and browser a change made now would be recorded with, to pass on to a call Novu makes to itself for
 * the same person: the request's own, or those that code acting for someone kept. Empty when there are none.
 */
export function readAuditRequestOrigin(): AuditRequestOrigin {
  const { ip, userAgent } = readAuditRequestFacts();

  return { ...(ip ? { ip } : {}), ...(userAgent ? { userAgent } : {}) };
}

/**
 * Runs `callback` with every change it makes attributed to `actor` through `source`, whatever request it runs
 * in: for code that acts for someone the request doesn't name, such as the Copilot answering in a chat.
 *
 * The request's IP and browser are left out, since such a request is usually Novu's own. Pass
 * `keepRequestOrigin` when the request does come from the person: a setup page opened from a link with no one
 * signed in, or a turn of Novu's own agents, which runs with the person's request to the chat as its origin (see
 * `runWithAuditRequestOrigin`). Inside another actor's run, that is the request the outer actor kept, if it kept one.
 */
export function runAsAuditActor<T>(
  actor: AuditActorInput,
  source: AuditSourceEnum,
  callback: () => T,
  options: { keepRequestOrigin?: boolean } = {}
): T {
  const current = storage.getStore();
  const request = current?.kind === 'request' ? current : current?.origin;
  const origin = options.keepRequestOrigin ? request : undefined;

  return storage.run({ kind: 'actor', actor, source, ...(origin ? { origin } : {}) }, callback);
}

/**
 * Runs `callback` with none of its changes recorded on their own: for one action made of others, which records
 * itself once around them. Publishing saves workflows and layouts in the target environment but is one publish;
 * creating an environment also creates its integrations, but is one created environment.
 */
export function runWithoutAuditRecording<T>(callback: () => T): T {
  return muted.run(true, callback);
}

/** Whether the code running now is inside `runWithoutAuditRecording`. */
export function isAuditRecordingMuted(): boolean {
  return muted.getStore() === true;
}

/** What the current request tells about who is making a change and from where; empty outside a request. */
export function readAuditRequestFacts(): AuditRequestFacts {
  const store = storage.getStore();

  if (!store) {
    return {};
  }

  if (store.kind === 'actor') {
    const { origin } = store;

    return {
      actor: store.actor,
      source: store.source,
      ...(origin ? { ip: readClientIp(origin.getClientIp), userAgent: readHeader(origin.request, 'user-agent') } : {}),
    };
  }

  const { request } = store;

  return {
    session: request.user,
    authScheme: request.authScheme,
    ip: readClientIp(store.getClientIp),
    userAgent: readHeader(request, 'user-agent'),
    novuUserAgent: readHeader(request, 'novu-user-agent'),
    secretKey: readSecretKey(request),
  };
}

function readClientIp(getClientIp: () => string | undefined): string | undefined {
  try {
    return getClientIp() || undefined;
  } catch {
    return undefined;
  }
}

function readHeader(request: AuditRequest, name: string): string | undefined {
  const value = request.headers[name];
  const text = Array.isArray(value) ? value[0] : value;

  return text ? text.slice(0, MAX_HEADER_LENGTH) : undefined;
}

/** The key a request signed in with: the hash it is stored under, read as the API key strategy reads it. */
function readSecretKey(request: AuditRequest): AuditRequestFacts['secretKey'] {
  const { authorization } = request.headers;

  if (typeof authorization !== 'string' || !authorization.startsWith(API_KEY_PREFIX)) {
    return undefined;
  }

  const key = authorization.slice(API_KEY_PREFIX.length);

  if (!key) {
    return undefined;
  }

  const hash = createHash('sha256').update(key).digest('hex');

  return key.length >= MIN_API_KEY_LENGTH ? { hash, last4: key.slice(-4) } : { hash };
}
