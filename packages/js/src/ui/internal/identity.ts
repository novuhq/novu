import type { Novu } from '../../novu';

/**
 * Names the app, subscriber and context a client is signed in as, or `undefined` until the subscriber is known.
 * Encoded as a JSON tuple: ids may contain any separator, and two different identities must never read alike.
 */
export function getIdentityKey(novu: Novu): string | undefined {
  const { subscriberId } = novu;
  if (subscriberId === undefined) {
    return undefined;
  }

  return JSON.stringify([novu.applicationIdentifier, subscriberId, novu.contextKey]);
}

export function subscribeToIdentity(novu: Novu, onChange: () => void): () => void {
  return novu.on('session.initialize.resolved', onChange);
}

export function subscribeToSignIn(novu: Novu, onChange: () => void): () => void {
  const offPending = novu.on('session.initialize.pending', onChange);
  const offResolved = subscribeToIdentity(novu, onChange);

  return () => {
    offPending();
    offResolved();
  };
}

export type IdentitySwitchHandlers = {
  reset: () => void;
  refetch: () => void;
};

/**
 * What a view shows. `mounting`: its mount fetch waits on the sign-in that is running, so that sign-in needs no
 * refetch. `cleared`: a sign-out or a failed sign-in left it empty, so the next sign-in refetches, the same user
 * included. `stale`: a renewal failed while it showed the user, so its loads may have failed; the next sign-in of the
 * same user refetches without clearing it.
 */
type ShownIdentity = { kind: 'mounting' } | { kind: 'signedIn'; key: string; stale: boolean } | { kind: 'cleared' };

function shownAtMount(novu: Novu): ShownIdentity {
  const state = novu.sessionState.kind;
  const key = getIdentityKey(novu);
  if (state === 'signedOut') {
    return { kind: 'cleared' };
  }
  if (key !== undefined) {
    return { kind: 'signedIn', key, stale: state === 'unavailable' };
  }

  return state === 'signingIn' ? { kind: 'mounting' } : { kind: 'cleared' };
}

export function subscribeToIdentitySwitch(novu: Novu, { reset, refetch }: IdentitySwitchHandlers): () => void {
  let shown = shownAtMount(novu);

  return subscribeToIdentity(novu, () => {
    const key = getIdentityKey(novu);
    if (key === undefined) {
      if (shown.kind === 'signedIn') {
        reset();
      }
      shown = { kind: 'cleared' };

      return;
    }
    if (novu.sessionState.kind === 'unavailable') {
      if (shown.kind === 'signedIn') {
        shown = { ...shown, stale: true };
      }

      return;
    }
    const previous = shown;
    shown = { kind: 'signedIn', key, stale: false };
    if (previous.kind === 'mounting') {
      return;
    }
    if (previous.kind === 'signedIn' && previous.key === key) {
      if (previous.stale) {
        refetch();
      }

      return;
    }
    reset();
    refetch();
  });
}
