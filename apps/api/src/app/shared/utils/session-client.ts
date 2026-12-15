const SESSION_CLIENT_RE = /^@novu\/([a-z0-9-]{1,32})@(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})(?:[-+].*)?$/;

export enum SubscriberSessionSourceEnum {
  INBOX = 'inbox',
  LEGACY_WIDGET = 'legacy-widget',
}

const FALLBACK_CLIENT: Record<SubscriberSessionSourceEnum, string> = {
  [SubscriberSessionSourceEnum.INBOX]: 'unknown',
  [SubscriberSessionSourceEnum.LEGACY_WIDGET]: 'legacy-widget',
};

/** `@novu/<sdk>@<major>.<minor>.<patch>` from the `novu-client-version` header, or undefined when it doesn't say. */
export function parseSessionClient(clientVersionHeader?: string): string | undefined {
  const match = clientVersionHeader ? SESSION_CLIENT_RE.exec(clientVersionHeader) : null;
  if (!match) {
    return undefined;
  }

  return `@novu/${match[1]}@${match[2]}.${match[3]}.${match[4]}`;
}

/** The SDK a session came from, as the readiness stats and the access log both name it. */
export function sessionClientLabel(
  clientVersionHeader: string | undefined,
  source: SubscriberSessionSourceEnum
): string {
  return parseSessionClient(clientVersionHeader) ?? FALLBACK_CLIENT[source];
}
