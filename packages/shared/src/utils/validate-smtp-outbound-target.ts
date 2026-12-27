import {
  assertSafeOutboundUrl,
  normalizeHostnameForLookup,
  resolvePublicAddresses,
  SsrfBlockedError,
} from './ssrf-url-validation';

export { SsrfBlockedError };

const UNSAFE_SMTP_HOST_PATTERN = /[\s/\\#?@&=:;%]/;

export type SmtpOutboundTlsOptions = {
  secure?: boolean;
  requireTls?: boolean;
  ignoreTls?: boolean;
};

export function assertSafeSmtpHostFormat(host: string | undefined): string {
  const trimmed = host?.trim();

  if (!trimmed) {
    throw new SsrfBlockedError('INVALID_URL', 'SMTP host is required.');
  }

  if (UNSAFE_SMTP_HOST_PATTERN.test(trimmed)) {
    throw new SsrfBlockedError('INVALID_URL', 'SMTP host contains invalid characters.');
  }

  const normalized = normalizeHostnameForLookup(trimmed);

  // Also rejects private IP addresses, unless NOVU_SAFE_OUTBOUND_ALLOW lists them.
  assertSafeOutboundUrl(`https://${normalized}`);

  return normalized;
}

export function assertSafeSmtpPort(port: number | string | undefined): number {
  const parsed = Number(port);

  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new SsrfBlockedError('INVALID_URL', 'SMTP port must be an integer between 1 and 65535.');
  }

  return parsed;
}

export function assertSafeSmtpOutboundTargetSync(
  host: string | undefined,
  port: number | string | undefined,
  _tlsOptions: SmtpOutboundTlsOptions
): void {
  assertSafeSmtpHostFormat(host);
  assertSafeSmtpPort(port);
}

export type SafeSmtpPinnedTarget = {
  hostname: string;
  address: string;
  port: number;
};

export async function resolveSafeSmtpPinnedTarget(
  host: string | undefined,
  port: number | string | undefined,
  _tlsOptions: SmtpOutboundTlsOptions
): Promise<SafeSmtpPinnedTarget> {
  const hostname = assertSafeSmtpHostFormat(host);
  const parsedPort = assertSafeSmtpPort(port);
  const addresses = await resolvePublicAddresses(hostname);
  const chosen = addresses[0];

  if (!chosen) {
    throw new SsrfBlockedError('DNS_LOOKUP_FAILED', `Unable to resolve hostname "${hostname}".`, { hostname });
  }

  return {
    hostname,
    address: chosen.address,
    port: parsedPort,
  };
}

export async function assertSafeSmtpOutboundTarget(
  host: string | undefined,
  port: number | string | undefined,
  tlsOptions: SmtpOutboundTlsOptions
): Promise<void> {
  await resolveSafeSmtpPinnedTarget(host, port, tlsOptions);
}
