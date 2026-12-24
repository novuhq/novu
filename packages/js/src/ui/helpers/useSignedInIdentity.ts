import { type Accessor, createMemo } from 'solid-js';
import type { Context } from '../../types';
import { useNovu } from '../context';
import { createIdentityKey } from '../core/stores/events';

export type SignedInIdentity = {
  kind: 'subscriber' | 'token';
  subscriberId: string | undefined;
  context: Context | undefined;
  contextKeys: string[];
};

export const useSignedInIdentity = (): Accessor<SignedInIdentity> => {
  const novu = useNovu();
  const identityKey = createIdentityKey(novu);

  return createMemo((): SignedInIdentity => {
    identityKey();
    const current = novu();

    return {
      kind: current.options.tokenEndpoint || current.options.getToken ? 'token' : 'subscriber',
      subscriberId: current.subscriberId,
      context: current.context,
      contextKeys: current.session?.contextKeys ?? [],
    };
  });
};
