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

function assertOnServer(url: string, serverUrl: string, blockedPrefix: string): void {
  const pinnedUrl = resolveSafeChatWebhookUrl(serverUrl, blockedPrefix);

  if (new URL(url).origin !== new URL(pinnedUrl).origin) {
    // Leaves both URLs out, as the message reaches logs and execution details.
    throw new Error(`${blockedPrefix}: The webhook URL is not on the integration's Server URL.`);
  }
}

function withoutHostHeader(headers: Record<string, string> | undefined): Record<string, string> | undefined {
  return headers && Object.fromEntries(Object.entries(headers).filter(([name]) => name.toLowerCase() !== 'host'));
}

export async function safeChatWebhookJsonRequest<T = unknown>(options: {
  url: string;
  method?: 'POST';
  headers?: Record<string, string>;
  body?: string | Record<string, unknown>;
  blockedPrefix?: string;
  /**
   * For providers that attach an integration credential to the request. The webhook URL and the headers can come from
   * the trigger or the subscriber, so the credential may only go to this server: other origins are refused, redirects
   * aren't followed, and a `Host` header can't pick another site behind the same address.
   *
   * Integrations saved before the Server URL existed have none. They keep sending to any safe URL, so their
   * credential is only protected once one is set.
   */
  serverUrl?: string;
}) {
  const blockedPrefix = options.blockedPrefix ?? DEFAULT_BLOCKED_PREFIX;
  const safeUrl = resolveSafeChatWebhookUrl(options.url, blockedPrefix);
  const serverUrl = options.serverUrl?.trim();

  if (serverUrl) {
    assertOnServer(safeUrl, serverUrl, blockedPrefix);
  }

  const response = await safeOutboundJsonRequest<T>({
    url: safeUrl,
    method: options.method ?? 'POST',
    headers: serverUrl ? withoutHostHeader(options.headers) : options.headers,
    body: options.body,
    ...(serverUrl ? { maxRedirects: 0 } : {}),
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
