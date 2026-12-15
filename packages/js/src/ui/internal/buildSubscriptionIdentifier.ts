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
 * Whether a subscription the server returned is the one a hook shows. A hook that names its own `identifier` matches
 * it exactly. A hook on the default identifier also matches the default without context: the server stores that when
 * context preferences (`IS_CONTEXT_PREFERENCES_ENABLED`, off by default when self-hosted) are off.
 */
export function isShownSubscription(
  subscription: { topicKey: string; identifier: string },
  shown: { topicKey: string; identifier?: string; subscriberId?: string; contextKey?: string }
) {
  if (subscription.topicKey !== shown.topicKey) {
    return false;
  }
  if (shown.identifier !== undefined) {
    return subscription.identifier === shown.identifier;
  }

  return [shown.contextKey, undefined].some(
    (contextKey) =>
      subscription.identifier ===
      buildSubscriptionIdentifier({ topicKey: shown.topicKey, subscriberId: shown.subscriberId, contextKey })
  );
}
