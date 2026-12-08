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

export type IdentitySwitchHandlers = {
  reset: () => void;
  refetch: () => void;
};

/**
 * What a view shows. `mounting`: its mount fetch waits on the sign-in that is running, so that sign-in needs no
 * refetch. `cleared`: a sign-out or a failed sign-in left it empty, so the next sign-in refetches, the same user
 * included.
 */
type ShownIdentity = { kind: 'mounting' } | { kind: 'signedIn'; key: string } | { kind: 'cleared' };

function shownAtMount(novu: Novu): ShownIdentity {
  if (novu.isSignedOut) {
    return { kind: 'cleared' };
  }
  const key = getIdentityKey(novu);
  if (key !== undefined) {
    return { kind: 'signedIn', key };
  }

  return novu.isSigningIn ? { kind: 'mounting' } : { kind: 'cleared' };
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
    if (shown.kind === 'signedIn' && shown.key === key) {
      return;
    }
    const previous = shown;
    shown = { kind: 'signedIn', key };
    if (previous.kind !== 'mounting') {
      reset();
      refetch();
    }
  });
}
