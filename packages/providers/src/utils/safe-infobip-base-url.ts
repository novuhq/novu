import {
  assertSafeOutboundUrl,
  normalizeOutboundHttpUrl,
  SsrfBlockedError,
} from '@novu/shared/utils/ssrf-url-validation';

const DEFAULT_BLOCKED_PREFIX = 'Infobip base URL blocked';

/**
 * Infobip issues per-account base URLs on `api.infobip.com` and on regional API
 * domains such as `api-in.infobip.com` (e.g. `<id>.api.infobip.com`, `<id>.api-in.infobip.com`).
 */
const INFOBIP_API_DOMAIN_LABEL = /^api(-[a-z0-9]+)*$/;
const INFOBIP_ROOT_SUFFIX = '.infobip.com';
const HOSTNAME_HINT = '*.api.infobip.com or a regional *.api-<region>.infobip.com';

function isAllowedInfobipHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();

  if (!normalized.endsWith(INFOBIP_ROOT_SUFFIX)) {
    return false;
  }

  const labels = normalized.slice(0, -INFOBIP_ROOT_SUFFIX.length).split('.');
  const apiDomainLabel = labels[labels.length - 1];

  return INFOBIP_API_DOMAIN_LABEL.test(apiDomainLabel) && labels.every((label) => label.length > 0);
}

export function resolveSafeInfobipBaseUrl(rawUrl: string | undefined, blockedPrefix = DEFAULT_BLOCKED_PREFIX): string {
  const trimmed = rawUrl?.trim();

  if (!trimmed) {
    throw new Error(`${blockedPrefix}: Base URL is required.`);
  }

  const url = normalizeOutboundHttpUrl(trimmed);

  if (!url) {
    throw new Error(`${blockedPrefix}: Invalid URL format.`);
  }

  let parsed: URL;

  try {
    parsed = assertSafeOutboundUrl(url);
  } catch (err) {
    if (err instanceof SsrfBlockedError) {
      throw new Error(`${blockedPrefix}: ${err.message}`);
    }
    throw err;
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`${blockedPrefix}: Only https URLs are allowed.`);
  }

  if (!isAllowedInfobipHostname(parsed.hostname)) {
    throw new Error(`${blockedPrefix}: Hostname must be an Infobip API endpoint (${HOSTNAME_HINT}).`);
  }

  return url;
}
