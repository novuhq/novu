export function buildSubscriptionIdentifier({
  topicKey,
  subscriberId,
  contextKey,
}: {
  topicKey: string;
  subscriberId?: string;
  contextKey?: string;
}) {
  const base = `tk_${topicKey}:si_${subscriberId}`;

  // Include context in identifier for uniqueness (only when auto-generated)
  if (contextKey && contextKey.length > 0) {
    return `${base}:ctx_${contextKey}`;
  }

  return base;
}

/**
 * Whether the server's identifier names the subscription asked for as `identifier`. With context preferences off
 * (`IS_CONTEXT_PREFERENCES_ENABLED`, off by default when self-hosted), the server drops the `:ctx_` part.
 */
export function isSameSubscriptionIdentifier(serverIdentifier: string, identifier: string) {
  return serverIdentifier === identifier || serverIdentifier === identifier.split(':ctx_')[0];
}
