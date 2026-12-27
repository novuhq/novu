import { safeOutboundJsonRequest } from '@novu/shared/utils/safe-outbound-http';
import {
  assertSafeOutboundUrl,
  normalizeOutboundHttpUrl,
  SsrfBlockedError,
} from '@novu/shared/utils/ssrf-url-validation';

const DEFAULT_BLOCKED_PREFIX = 'Chat webhook URL blocked';

export function resolveSafeChatWebhookUrl(rawUrl: string, blockedPrefix = DEFAULT_BLOCKED_PREFIX): string {
  const url = normalizeOutboundHttpUrl(rawUrl);

  if (!url) {
    throw new Error(`${blockedPrefix}: Invalid URL format.`);
  }

  try {
    assertSafeOutboundUrl(url);
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw new Error(`${blockedPrefix}: ${err.message}`);
    }
    throw err;
  }

  return url;
}

/**
 * For providers that attach an integration credential to a webhook URL. That URL comes from the trigger or the
 * subscriber, so the credential may only go to the server saved on the integration. Returns the URL to call.
 * The messages leave both URLs out, as they reach logs and execution details.
 *
 * Integrations saved before the Server URL existed have none. They keep sending to any safe URL, so their credential
 * is only protected once one is set.
 */
export function resolvePinnedChatWebhookUrl(
  rawUrl: string,
  serverUrl: string | undefined,
  blockedPrefix = DEFAULT_BLOCKED_PREFIX
): string {
  const url = resolveSafeChatWebhookUrl(rawUrl, blockedPrefix);

  if (!serverUrl?.trim()) {
    return url;
  }

  const pinnedUrl = resolveSafeChatWebhookUrl(serverUrl, blockedPrefix);

  if (new URL(url).origin !== new URL(pinnedUrl).origin) {
    throw new Error(`${blockedPrefix}: The webhook URL is not on the integration's Server URL.`);
  }

  return url;
}

export async function safeChatWebhookJsonRequest<T = unknown>(options: {
  url: string;
  method?: 'POST';
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  blockedPrefix?: string;
}) {
  const blockedPrefix = options.blockedPrefix ?? DEFAULT_BLOCKED_PREFIX;
  const safeUrl = resolveSafeChatWebhookUrl(options.url, blockedPrefix);

  const response = await safeOutboundJsonRequest<T>({
    url: safeUrl,
    method: options.method ?? 'POST',
    headers: options.headers,
    body: options.body,
  }).catch((err: unknown) => {
    if (err instanceof SsrfBlockedError) {
      throw new Error(`${blockedPrefix}: ${err.message}`);
    }
    throw err;
  });

  if (response.statusCode < 200 || response.statusCode >= 300) {
    throw new Error(`${blockedPrefix}: Request failed with status ${response.statusCode}`);
  }

  return response;
}
