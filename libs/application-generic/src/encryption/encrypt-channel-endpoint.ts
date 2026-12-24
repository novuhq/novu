import {
  ChannelEndpointByType,
  ChannelEndpointType,
  ENDPOINT_TYPES,
  isMaskedSecret,
  MASKED_SECRET_FILL,
  maskSecret,
} from '@novu/shared';

import { decryptApiKey, encryptApiKey } from './encrypt-provider';

/**
 * String fields inside a channel-endpoint `endpoint` document that must be
 * encrypted at rest, keyed by endpoint type. Unknown types omit an entry and
 * pass through unchanged (e.g. chat `webhook` keeps its url plaintext).
 */
const ENDPOINT_SECRET_STRING_FIELDS: Partial<Record<ChannelEndpointType, readonly string[]>> = {
  [ENDPOINT_TYPES.TOOL_WEBHOOK]: ['url'],
  [ENDPOINT_TYPES.PAGERDUTY_SERVICE]: ['routingKey'],
  [ENDPOINT_TYPES.OPSGENIE_INTEGRATION]: ['apiKey'],
  // The webhook URL embeds the routing secret in its path; authToken is an optional bearer token.
  [ENDPOINT_TYPES.GRAFANA_ONCALL_INTEGRATION]: ['url', 'authToken'],
};

/** Called with each non-empty secret value and its key: the field name, or `headers.<name>` for a header value. */
type SecretTransform = (value: string, key: string) => string;

function transformHeaderValues(headers: Record<string, unknown>, transform: SecretTransform): Record<string, unknown> {
  const transformed: Record<string, unknown> = {};

  for (const [headerKey, headerValue] of Object.entries(headers)) {
    if (typeof headerValue === 'string') {
      transformed[headerKey] = headerValue.length > 0 ? transform(headerValue, `headers.${headerKey}`) : headerValue;
    } else {
      // Non-string values are unexpected for TOOL_WEBHOOK headers; leave unchanged
      // so a single bad entry cannot skip encryption of the remaining string secrets.
      transformed[headerKey] = headerValue;
    }
  }

  return transformed;
}

function transformEndpoint<T extends ChannelEndpointType>(
  type: T,
  endpoint: ChannelEndpointByType[T],
  transform: SecretTransform
): ChannelEndpointByType[T] {
  const secretFields = ENDPOINT_SECRET_STRING_FIELDS[type];
  if (!secretFields) {
    return endpoint;
  }

  const result: Record<string, unknown> = { ...(endpoint as Record<string, unknown>) };

  for (const key of secretFields) {
    const value = result[key];
    if (typeof value === 'string' && value.length > 0) {
      result[key] = transform(value, key);
    }
  }

  if (type === ENDPOINT_TYPES.TOOL_WEBHOOK) {
    const headers = result.headers;
    if (headers && typeof headers === 'object' && !Array.isArray(headers)) {
      result.headers = transformHeaderValues(headers as Record<string, unknown>, transform);
    }
  }

  return result as ChannelEndpointByType[T];
}

/**
 * Encrypt secret fields inside a channel-endpoint `endpoint` document.
 *
 * Uses the same prefix-based pattern as `encryptApiKey` so calling this
 * helper on an already-encrypted record is a no-op (idempotent). Unknown
 * endpoint types pass through unchanged.
 */
export function encryptChannelEndpoint<T extends ChannelEndpointType>(
  type: T,
  endpoint: ChannelEndpointByType[T]
): ChannelEndpointByType[T] {
  return transformEndpoint(type, endpoint, encryptApiKey);
}

/**
 * Decrypt secret fields inside a channel-endpoint `endpoint` document.
 *
 * Idempotent: legacy unprefixed values pass through unchanged. Always
 * decrypt at use-time only — never persist the decrypted form back.
 */
export function decryptChannelEndpoint<T extends ChannelEndpointType>(
  type: T,
  endpoint: ChannelEndpointByType[T]
): ChannelEndpointByType[T] {
  return transformEndpoint(type, endpoint, decryptApiKey);
}

/**
 * A decrypted channel-endpoint `endpoint` document as a caller may see it: every non-empty secret field (the
 * same ones encrypted at rest) replaced by `mask(value)`. Endpoint types without secret fields pass through.
 */
export function maskChannelEndpoint<T extends ChannelEndpointType>(
  type: T,
  endpoint: ChannelEndpointByType[T],
  mask: (value: string) => string
): ChannelEndpointByType[T] {
  return transformEndpoint(type, endpoint, mask);
}

/** Every non-empty secret value by its key, read through `transformEndpoint` so it visits the same fields. */
function collectSecrets<T extends ChannelEndpointType>(
  type: T,
  endpoint: ChannelEndpointByType[T] | undefined
): Map<string, string> {
  const secrets = new Map<string, string>();
  if (endpoint) {
    transformEndpoint(type, endpoint, (value, key) => {
      secrets.set(key, value);

      return value;
    });
  }

  return secrets;
}

/**
 * Puts the stored secrets back where a client sent a mask, which is how it says "unchanged": a secret field (or
 * header value) sent as `MASKED_SECRET_FILL` or as the mask of the stored value keeps the stored value. Any other
 * masked secret can't be saved; its key (`headers.<name>` for a header) is reported in `unresolvedKeys`. With no
 * stored endpoint (a create), every masked secret is reported.
 *
 * A stored secret only goes where it went before: with a new `url`, a header value or `authToken` kept through its
 * mask would be sent to the new url, so it isn't restored and its key is reported in `urlChangedKeys`.
 */
export function restoreMaskedChannelEndpoint<T extends ChannelEndpointType>(
  type: T,
  endpoint: ChannelEndpointByType[T],
  storedDecryptedEndpoint: ChannelEndpointByType[T] | undefined
): { endpoint: ChannelEndpointByType[T]; unresolvedKeys: string[]; urlChangedKeys: string[] } {
  const storedSecrets = collectSecrets(type, storedDecryptedEndpoint);
  const storedValueFor = (value: string, key: string): string | undefined => {
    const storedValue = storedSecrets.get(key);
    if (storedValue === undefined) {
      return undefined;
    }

    return value === MASKED_SECRET_FILL || value === maskSecret(storedValue) ? storedValue : undefined;
  };

  const url = urlOf(endpoint);
  const restoredUrl = url !== undefined && isMaskedSecret(url) ? (storedValueFor(url, 'url') ?? url) : url;
  const isUrlChanged = restoredUrl !== urlOf(storedDecryptedEndpoint);

  const unresolvedKeys: string[] = [];
  const urlChangedKeys: string[] = [];
  const restored = transformEndpoint(type, endpoint, (value, key) => {
    if (!isMaskedSecret(value)) {
      return value;
    }

    const storedValue = storedValueFor(value, key);
    if (storedValue === undefined) {
      unresolvedKeys.push(key);

      return value;
    }

    if (isUrlChanged) {
      urlChangedKeys.push(key);

      return value;
    }

    return storedValue;
  });

  return { endpoint: restored, unresolvedKeys, urlChangedKeys };
}

function urlOf(endpoint: object | undefined): string | undefined {
  const url = (endpoint as { url?: unknown } | undefined)?.url;

  return typeof url === 'string' ? url : undefined;
}
