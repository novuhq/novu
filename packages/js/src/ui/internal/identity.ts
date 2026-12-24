import type { Novu } from '../../novu';
import type { SubscriberTokenRequiredError } from '../../utils/errors';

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

export function getSubscriberTokenRefusal(novu: Novu): SubscriberTokenRequiredError | undefined {
  const state = novu.sessionState;

  return state.kind === 'refused' ? state.error : undefined;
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
 * included. `switching`: it was cleared when a switch of subscriber or context started, so the end of that sign-in
 * refetches, whether it succeeded or not, and a failure shows as the view's error. `stale`: a renewal failed while it
 * showed the user, so its loads may have failed; the next sign-in of the same user refetches without clearing it.
 */
type ShownIdentity =
  | { kind: 'mounting' }
  | { kind: 'signedIn'; key: string; stale: boolean }
  | { kind: 'switching' }
  | { kind: 'cleared' };

function shownAtMount(novu: Novu): ShownIdentity {
  const state = novu.sessionState.kind;
  const key = getIdentityKey(novu);
  if (state === 'signedOut' || state === 'refused') {
    return { kind: 'cleared' };
  }
  // A subscriber signed in with a hash names its identity before the server accepts it.
  if (key !== undefined && novu.session !== undefined) {
    return { kind: 'signedIn', key, stale: state === 'unavailable' };
  }

  return state === 'signingIn' ? { kind: 'mounting' } : { kind: 'cleared' };
}

export function subscribeToIdentitySwitch(novu: Novu, { reset, refetch }: IdentitySwitchHandlers): () => void {
  let shown = shownAtMount(novu);

  // A switch of subscriber or context drops the data it showed when it starts, so it never shows while the next loads.
  const offPending = novu.on('session.initialize.pending', () => {
    if (shown.kind === 'signedIn' && getIdentityKey(novu) !== shown.key) {
      reset();
      shown = { kind: 'switching' };
    }
  });
  // Nobody is signed in: a sign-out, or a failed first sign-in or switch.
  const onNoSubscriber = () => {
    // A mount fetch that waited on a sign-in the app signed out of fails with nobody to show it to.
    if (shown.kind === 'signedIn' || (shown.kind === 'mounting' && novu.sessionState.kind === 'signedOut')) {
      reset();
    } else if (shown.kind === 'switching') {
      refetch();
    }
    shown = { kind: 'cleared' };
  };
  const onSignedIn = (key: string) => {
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
  };
  const offResolved = subscribeToIdentity(novu, () => {
    const key = getIdentityKey(novu);
    if (novu.sessionState.kind === 'refused') {
      if (shown.kind === 'signedIn') {
        reset();
      }
      refetch();
      shown = { kind: 'cleared' };

      return;
    }
    if (key === undefined || novu.session === undefined) {
      onNoSubscriber();

      return;
    }
    if (novu.sessionState.kind === 'unavailable') {
      if (shown.kind === 'signedIn') {
        shown = { ...shown, stale: true };
      }

      return;
    }
    onSignedIn(key);
  });

  return () => {
    offPending();
    offResolved();
  };
}
