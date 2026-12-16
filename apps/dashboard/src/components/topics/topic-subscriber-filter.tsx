import { DataClassEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { ContextFilter } from '@/components/contexts/context-filter';
import { HIDDEN_SEARCH_TOOLTIP } from '@/components/data-privacy/hidden-data-copy';
import { useHidesDataClass } from '@/components/data-privacy/hooks/use-hides-data-class';
import { Button } from '@/components/primitives/button';
import { FacetedFormFilter } from '@/components/primitives/form/faceted-filter/facated-form-filter';
import { useEnvironment } from '@/context/environment/hooks';
import { useFeatureFlag } from '@/hooks/use-feature-flag';
import { cn } from '@/utils/ui';

type TopicSubscriberFilterProps = {
  topicKey: string;
  onSubscriberIdChange: (subscriberId?: string) => void;
  subscriberId?: string;
  isLoading?: boolean;
  onLoadingChange?: (isLoading: boolean) => void;
  contextKeys?: string[];
  onContextKeysChange?: (contextKeys: string[]) => void;
  className?: string;
};

export function TopicSubscriberFilter({
  topicKey,
  onSubscriberIdChange,
  subscriberId,
  isLoading,
  onLoadingChange,
  contextKeys,
  onContextKeysChange,
  className,
}: TopicSubscriberFilterProps) {
  const isContextPreferencesEnabled = useFeatureFlag(FeatureFlagsKeysEnum.IS_CONTEXT_PREFERENCES_ENABLED);
  const hidesSubscriberDetails = useHidesDataClass(DataClassEnum.SUBSCRIBER_PROFILE);
  const queryClient = useQueryClient();
  const { currentEnvironment } = useEnvironment();
  const debounceTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [subscriberIdValue, setSubscriberIdValue] = useState(subscriberId || '');

  useEffect(() => {
    setSubscriberIdValue(subscriberId || '');
  }, [subscriberId]);

  const clearDebounceTimeout = () => {
    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
      debounceTimeoutRef.current = null;
    }
  };

  const debouncedSubscriberIdChange = (value: string) => {
    clearDebounceTimeout();

    debounceTimeoutRef.current = setTimeout(() => {
      onLoadingChange?.(true);

      queryClient.cancelQueries({
        queryKey: ['topic-subscriptions', currentEnvironment?._id, topicKey],
      });

      onSubscriberIdChange(value.trim() ? value : undefined);

      debounceTimeoutRef.current = null;
    }, 400);
  };

  const handleSubscriberIdChange = (value: string) => {
    setSubscriberIdValue(value);
    debouncedSubscriberIdChange(value);
  };

  const handleReset = () => {
    clearDebounceTimeout();
    onLoadingChange?.(true);
    setSubscriberIdValue('');
    onSubscriberIdChange(undefined);
  };

  useEffect(() => {
    return clearDebounceTimeout;
  }, []);

  return (
    <div className={cn('flex items-center gap-2', className, isLoading ? 'pointer-events-none opacity-70' : '')}>
      {contextKeys !== undefined && onContextKeysChange && isContextPreferencesEnabled && (
        <ContextFilter
          contextKeys={contextKeys}
          onContextKeysChange={onContextKeysChange}
          defaultOnClear={true}
          size="small"
        />
      )}

      <FacetedFormFilter
        type="text"
        size="small"
        title="Subscriber ID"
        value={subscriberIdValue}
        onChange={handleSubscriberIdChange}
        placeholder="Search by subscriber ID"
      />

      {/* Drawn only to say why: no name or email search exists here, and Hide would refuse one. */}
      {hidesSubscriberDetails && (
        <>
          <FacetedFormFilter type="text" size="small" title="Name" lockedReason={HIDDEN_SEARCH_TOOLTIP.subscriber} />
          <FacetedFormFilter
            type="text"
            size="small"
            title="Email address"
            lockedReason={HIDDEN_SEARCH_TOOLTIP.subscriber}
          />
        </>
      )}

      {subscriberId && (
        <Button variant="secondary" mode="ghost" size="2xs" onClick={handleReset} disabled={isLoading}>
          Reset
        </Button>
      )}
    </div>
  );
}
