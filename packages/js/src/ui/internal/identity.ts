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

type ShownIdentity = { kind: 'none' } | { kind: 'signedIn'; key: string } | { kind: 'signedOut' };

/**
 * Keeps a view in step with who is signed in on `novu`. The first sign-in is not a switch: the view's own mount fetch
 * covers it. A sign-out only resets, as nobody's data can be fetched. Another subscriber or context, or any sign-in
 * after a sign-out (the same user included), resets and refetches.
 */
export function subscribeToIdentitySwitch(novu: Novu, { reset, refetch }: IdentitySwitchHandlers): () => void {
  const initialKey = getIdentityKey(novu);
  let shown: ShownIdentity = novu.isSignedOut
    ? { kind: 'signedOut' }
    : initialKey === undefined
      ? { kind: 'none' }
      : { kind: 'signedIn', key: initialKey };

  return subscribeToIdentity(novu, () => {
    const key = getIdentityKey(novu);
    if (key === undefined) {
      if (shown.kind === 'signedIn') {
        reset();
      }
      if (shown.kind === 'signedIn' || novu.isSignedOut) {
        shown = { kind: 'signedOut' };
      }

      return;
    }
    if (shown.kind === 'signedIn' && shown.key === key) {
      return;
    }
    const previous = shown;
    shown = { kind: 'signedIn', key };
    if (previous.kind !== 'none') {
      reset();
      refetch();
    }
  });
}
