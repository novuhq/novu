import { AgentPlatformEnum } from '../../types/agent';

/**
 * Platforms whose user and thread IDs are the platform's own (a Slack user ID, a Telegram chat ID), naming no one. On
 * every other platform (email, WhatsApp, iMessage, and any added later) they may be the person's email address or
 * phone number.
 *
 * An ID is personal data only when it carries an email address or a phone number, so Hide shows the IDs of these
 * platforms and hides the rest under "Subscriber details".
 */
export const ADDRESS_FREE_PLATFORMS: ReadonlySet<string> = new Set<string>([
  AgentPlatformEnum.SLACK,
  AgentPlatformEnum.TEAMS,
  AgentPlatformEnum.TELEGRAM,
  AgentPlatformEnum.WEB_CHAT,
]);

/**
 * Whether a platform user's ID, `<platform>:<their ID there>`, is on an address-free platform. An ID without a
 * platform prefix, or on a platform not listed, may hold an address. Takes the value as read at run time, so a
 * missing ID or one that isn't a string is refused rather than thrown on.
 */
export function isAddressFreePlatformUserId(id: unknown): boolean {
  if (typeof id !== 'string') {
    return false;
  }

  const separator = id.indexOf(':');

  return separator > 0 && ADDRESS_FREE_PLATFORMS.has(id.slice(0, separator));
}
