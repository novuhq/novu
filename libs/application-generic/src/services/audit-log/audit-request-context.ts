import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type { AuditSourceEnum, UserSessionData } from '@novu/shared';
import type { AuditActorInput, AuditRequestFacts } from './audit-log.types';

/** The parts of an API request the audit log reads, and only once a change is recorded. */
export type AuditRequest = {
  headers: Record<string, string | string[] | undefined>;
  user?: UserSessionData;
  authScheme?: string;
};

type AuditRequestStore =
  | { kind: 'request'; request: AuditRequest; getClientIp: () => string | undefined }
  | { kind: 'actor'; actor: AuditActorInput; source: AuditSourceEnum };

const API_KEY_PREFIX = 'ApiKey ';
/** Shorter values aren't keys, and their last characters would give most of them away. */
const MIN_API_KEY_LENGTH = 16;
const MAX_HEADER_LENGTH = 256;

const storage = new AsyncLocalStorage<AuditRequestStore>();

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
 * Runs `callback` with every change it makes attributed to `actor` through `source`, whatever request it runs
 * in: for code that acts for someone the request doesn't name, such as the Copilot answering in a chat.
 */
export function runAsAuditActor<T>(actor: AuditActorInput, source: AuditSourceEnum, callback: () => T): T {
  return storage.run({ kind: 'actor', actor, source }, callback);
}

/** What the current request tells about who is making a change and from where; empty outside a request. */
export function readAuditRequestFacts(): AuditRequestFacts {
  const store = storage.getStore();

  if (!store) {
    return {};
  }

  if (store.kind === 'actor') {
    return { actor: store.actor, source: store.source };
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
