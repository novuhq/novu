import type { UserSessionData } from '@novu/shared';

/**
 * A snapshot of the member's name, so reading who changed an organization setting never needs a user lookup. Novu
 * staff signed in as the member show as Novu support, as in the audit log.
 */
export function getUserName(
  user: Pick<UserSessionData, 'firstName' | 'lastName' | 'email' | 'impersonatorId'>
): string {
  if (user.impersonatorId) {
    return 'Novu support';
  }

  return `${user.firstName ?? ''} ${user.lastName ?? ''}`.trim() || user.email || '';
}
