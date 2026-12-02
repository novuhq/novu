import type { Novu } from '@novu/js';
import { subscribeToSocketReconnect } from '@novu/js/internal';
import { useEffect } from 'react';
import { useDataRef } from './useDataRef';
import { useIdentityKey } from './useIdentityKey';

export const useSocketReconnect = (novu: Novu, onReconnect: () => void, enabled = true): void => {
  const identityKey = useIdentityKey(novu);
  const onReconnectRef = useDataRef(onReconnect);

  useEffect(() => {
    if (!enabled || identityKey === undefined) return;

    return subscribeToSocketReconnect(novu, () => onReconnectRef.current());
  }, [novu, identityKey, enabled, onReconnectRef]);
};
