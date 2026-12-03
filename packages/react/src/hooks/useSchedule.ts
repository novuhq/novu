import { NovuError, Schedule } from '@novu/js';
import { useEffect, useState } from 'react';
import { useIdentitySwitch } from './internal/useIdentitySwitch';
import { useNovu } from './NovuProvider';

export type UseScheduleProps = {
  onSuccess?: (data: Schedule) => void;
  onError?: (error: NovuError) => void;
};

export type UseScheduleResult = {
  schedule?: Schedule;
  error?: NovuError;
  isLoading: boolean; // initial loading
  isFetching: boolean; // the request is in flight
  refetch: () => Promise<void>;
};

export const useSchedule = (props?: UseScheduleProps): UseScheduleResult => {
  const { onSuccess, onError } = props || {};
  const [data, setData] = useState<Schedule>();
  const novu = useNovu();
  const { preferences } = novu;
  const [error, setError] = useState<NovuError>();
  const [isLoading, setIsLoading] = useState(true);
  const [isFetching, setIsFetching] = useState(false);

  const sync = (event: { data?: Schedule }) => {
    if (!event.data) {
      return;
    }
    setData(event.data);
  };

  const { begin } = useIdentitySwitch(novu, {
    reset: () => {
      setData(undefined);
      setError(undefined);
      setIsLoading(!novu.isSignedOut);
      setIsFetching(false);
    },
    refetch: () => void refetch(),
  });

  useEffect(() => {
    fetchSchedule();

    const listUpdatedCleanup = novu.on('preference.schedule.get.updated', sync);
    const listPendingCleanup = novu.on('preference.schedule.get.pending', sync);
    const listResolvedCleanup = novu.on('preference.schedule.get.resolved', sync);

    return () => {
      listUpdatedCleanup();
      listPendingCleanup();
      listResolvedCleanup();
    };
  }, [novu]);

  const fetchSchedule = async () => {
    const isCurrent = begin();
    if (!isCurrent) {
      return;
    }
    setIsFetching(true);
    const response = await preferences.schedule.get();
    if (!isCurrent()) {
      return;
    }
    if (response.error) {
      setError(response.error);
      onError?.(response.error);
    } else if (response.data) {
      setData(response.data);
      onSuccess?.(response.data);
    }
    setIsLoading(false);
    setIsFetching(false);
  };

  const refetch = () => {
    preferences.schedule.cache.clearAll();

    return fetchSchedule();
  };

  return {
    schedule: data,
    error,
    isLoading,
    isFetching,
    refetch,
  };
};
