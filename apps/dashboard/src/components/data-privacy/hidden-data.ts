import {
  type DataClassEnum,
  type DataPrivacySettings,
  type HideMode,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';

export type HiddenData = {
  /**
   * Whether Hide hides any data class from the signed-in member, as the API decides it: an Author or Viewer, in
   * Production, with Hide on and at least one of its options checked.
   */
  isRestricted: boolean;
  /**
   * How Hide treats each data class for the member: `'visible'`, `'all'` or `'sensitive'` (only fields matching the
   * word list). Every class is `'visible'` while the member isn't restricted. Decide per class, such as
   * `modes[DataClassEnum.SUBSCRIBER_PROFILE] !== 'visible'` before locking a subscriber search or making a profile read
   * only.
   */
  modes: Record<DataClassEnum, HideMode>;
};

const UNRESTRICTED: HiddenData = {
  isRestricted: false,
  modes: resolveHideModes(resolveDataPrivacySettings(undefined)),
};

/**
 * What Hide hides from a member the settings apply to, or from no one without settings. With every option unchecked
 * nothing is hidden, and the API treats the member as unrestricted, so this does too.
 */
export function resolveHiddenData(settings: DataPrivacySettings | undefined): HiddenData {
  if (!settings) {
    return UNRESTRICTED;
  }

  const modes = resolveHideModes(settings);

  return Object.values(modes).some((mode) => mode !== 'visible') ? { isRestricted: true, modes } : UNRESTRICTED;
}
