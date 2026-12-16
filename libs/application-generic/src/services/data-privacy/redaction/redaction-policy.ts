import {
  createSensitiveFieldMatcher,
  type DataClassEnum,
  type DataPrivacySettings,
  type HideMode,
  hidesAnything,
  resolveHideModes,
  type SensitiveFieldMatcher,
  type UserSessionData,
} from '@novu/shared';

/** A caller Hide masks: how each data class is treated, and the word list for "Sensitive fields only". */
export type RestrictedRedactionPolicy = {
  restricted: true;
  modes: Record<DataClassEnum, HideMode>;
  matcher: SensitiveFieldMatcher;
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
 * word list, or unrestricted while Hide is off or none of its options is checked.
 */
export function buildRedactionPolicy(settings: DataPrivacySettings): RedactionPolicy {
  const modes = resolveHideModes(settings);

  if (!hidesAnything(modes)) {
    return UNRESTRICTED_POLICY;
  }

  return { restricted: true, modes, matcher: createSensitiveFieldMatcher(settings.sensitiveFields) };
}
