/**
 * Subscriber identity used only by the dashboard Web Chat tester.
 * Customer-app smoke tests still use the raw dashboard user id (see the Cursor
 * install prompt), so Connected must never key off that id.
 */
export const DASHBOARD_WEB_CHAT_SUBSCRIBER_PREFIX = 'novu-dashboard-web-chat';

export function buildDashboardWebChatSubscriberId(userId: string): string {
  return `${DASHBOARD_WEB_CHAT_SUBSCRIBER_PREFIX}:${userId}`;
}

/**
 * The subscribers the dashboard signs in as: the session user, or their Web Chat tester.
 * Callers name one of these; the subscriber id always comes from the session user, never from the caller.
 */
export const DASHBOARD_SUBSCRIBER_IDENTITIES = ['user', 'webChatTester'] as const;

export type DashboardSubscriberIdentity = (typeof DASHBOARD_SUBSCRIBER_IDENTITIES)[number];

export function buildDashboardSubscriberId({
  userId,
  identity,
}: {
  userId: string;
  identity: DashboardSubscriberIdentity;
}): string {
  return identity === 'webChatTester' ? buildDashboardWebChatSubscriberId(userId) : userId;
}

export function isDashboardWebChatSubscriberId(subscriberId: string | null | undefined): boolean {
  if (!subscriberId) {
    return false;
  }

  return subscriberId.startsWith(`${DASHBOARD_WEB_CHAT_SUBSCRIBER_PREFIX}:`);
}
