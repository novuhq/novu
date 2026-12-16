import { DataClassEnum } from '@novu/shared';
import { useHiddenData } from '@/components/data-privacy/hooks/use-hidden-data';

/**
 * Whether Hide hides subscriber details from the signed-in member, for what a screen draws around them: name, email and
 * phone searches locked, the profile read only, no Save changes. Whether a given subscriber reads `••••••` comes from
 * the response (`isSubscriberProfileHidden`).
 */
export function useHidesSubscriberDetails(): boolean {
  return useHiddenData().modes[DataClassEnum.SUBSCRIBER_PROFILE] !== 'visible';
}
