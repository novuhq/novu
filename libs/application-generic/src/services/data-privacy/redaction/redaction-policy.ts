import {
  buildDashboardSubscriberId,
  createSensitiveFieldMatcher,
  DASHBOARD_SUBSCRIBER_IDENTITIES,
  type DataClassEnum,
  type DataPrivacySettings,
  type HideMode,
  hidesAnything,
  resolveHideModes,
  type SensitiveFieldMatcher,
  type UserSessionData,
} from '@novu/shared';

/**
 * A caller Hide masks: how each data class is treated, the word list for "Sensitive fields only", and the subscribers
 * that are the caller's own (`exceptOwnSubscriber`), none when left out.
 */
export type RestrictedRedactionPolicy = {
  restricted: true;
  modes: Record<DataClassEnum, HideMode>;
  matcher: SensitiveFieldMatcher;
  ownSubscriberIds?: readonly string[];
};

/** What a caller may see of the customer data in a response. */
export type RedactionPolicy = { restricted: false } | RestrictedRedactionPolicy;

/** Sees every value: Owners, Admins, API keys, Community, and everyone while Hide doesn't apply. */
export const UNRESTRICTED_POLICY: RedactionPolicy = Object.freeze({ restricted: false });

/** The Enterprise service that decides a caller's policy, bound to `REDACTION_SERVICE` when Enterprise is loaded. */
export interface IRedactionService {
  getPolicy(user: UserSessionData): Promise<RedactionPolicy>;
}

/**
 * The policy of a caller the organization's Hide covers: how each data class is treated under its settings and its
 * word list, or unrestricted while Hide is off or none of its options is checked. The session's member owns the
 * subscribers their dashboard tests with (`<userId>`, `novu-dashboard-web-chat:<userId>`): those hold the member's own
 * details, not a customer's, so their records stay visible to them. They come from the session alone, never from the
 * request; without a member's ID, no subscriber is the caller's own.
 */
export function buildRedactionPolicy(
  settings: DataPrivacySettings,
  member?: Pick<UserSessionData, '_id'>
): RedactionPolicy {
  const modes = resolveHideModes(settings);

  if (!hidesAnything(modes)) {
    return UNRESTRICTED_POLICY;
  }

  return {
    restricted: true,
    modes,
    matcher: createSensitiveFieldMatcher(settings.sensitiveFields),
    ownSubscriberIds: member?._id
      ? DASHBOARD_SUBSCRIBER_IDENTITIES.map((identity) => buildDashboardSubscriberId({ userId: member._id, identity }))
      : [],
  };
}
