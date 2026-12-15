import { useLaunchDarklyIdentified } from '@/hooks/use-feature-flag';
import { useFetchSubscription } from '@/hooks/use-fetch-subscription';

export function useArePermissionsSettled(): boolean {
  const { isLoading: isSubscriptionLoading } = useFetchSubscription();
  const isLaunchDarklyIdentified = useLaunchDarklyIdentified();

  return !isSubscriptionLoading && isLaunchDarklyIdentified;
}
