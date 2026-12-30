import { Accessor, createEffect, createSignal, onCleanup } from 'solid-js';
import { ListNotificationsArgs, ListNotificationsResponse } from '../../../notifications';
import type { NotificationFilter } from '../../../types';
import { isSameFilter } from '../../../utils/notification-utils';
import { useNovu } from '../../context';
import { createIdentitySwitchEffect, createSocketReconnectEffect } from '../../core/stores/events';
import { createInfiniteScroll } from '../../helpers';
import { refillList } from '../../internal/syncList';

type UseNotificationsInfiniteScrollProps = {
  options: Accessor<Exclude<ListNotificationsArgs, 'offset'>>;
};

export const useNotificationsInfiniteScroll = (props: UseNotificationsInfiniteScrollProps) => {
  const novuAccessor = useNovu();
  let filter = { ...props.options() };
  /** How many `refillList` calls are running. */
  const [refills, setRefills] = createSignal(0);

  const [data, { initialLoading, setEl, end, mutate, reset, clear }] = createInfiniteScroll(
    async (after) => {
      const { data } = await novuAccessor().notifications.list({ ...(props.options() || {}), after });

      return data && { data: data.notifications, hasMore: data.hasMore };
    },
    {
      paginationField: 'id',
      dependency: novuAccessor,
    }
  );

  createEffect(() => {
    const listener = ({ data }: { data: ListNotificationsResponse }) => {
      if (!data || !isSameFilter(filter, data.filter)) {
        return;
      }

      mutate({ data: data.notifications, hasMore: data.hasMore });
      if (data.hasMore) {
        setRefills((running) => running + 1);
        void refillList(novuAccessor(), filter).finally(() => setRefills((running) => running - 1));
      }
    };

    const cleanup = novuAccessor().on('notifications.list.updated', listener);

    onCleanup(() => cleanup());
  });

  createEffect(async () => {
    const newFilter = { ...props.options() };
    if (isSameFilter(filter, newFilter)) {
      return;
    }

    novuAccessor().notifications.clearCache();
    await reset();
    filter = newFilter;
  });

  createIdentitySwitchEffect(novuAccessor, { reset: clear, refetch: () => void reset() });

  createSocketReconnectEffect(novuAccessor, () => void reset());

  const refetch = async ({ filter }: { filter?: NotificationFilter }) => {
    novuAccessor().notifications.clearCache({ filter });
    await reset();
  };

  return { data, initialLoading, isRefilling: () => refills() > 0, setEl, end, refetch };
};
