import { isMaskedSecret } from '@novu/shared';
import { useState } from 'react';

/**
 * A secret field's two states: the saved mask, or an input for its replacement. The form keeps the mask until
 * something is typed, so saving an empty replacement leaves the stored secret as it is.
 */
export function useSecretReplacement({
  value,
  savedValue,
  onChange,
  isReplacing: controlledIsReplacing,
  requireNewValue = false,
}: {
  value: string | undefined;
  /** The mask of the secret on the server, when there is one. */
  savedValue?: string;
  onChange: (value: string) => void;
  /** Set when the replacement is started for the whole group of credentials rather than by the field's own Replace. */
  isReplacing?: boolean;
  /** Clearing the input leaves it empty instead of going back to the saved secret, so a new value has to be entered. */
  requireNewValue?: boolean;
}) {
  const [ownIsReplacing, setOwnIsReplacing] = useState(false);
  const isReplacing = controlledIsReplacing ?? ownIsReplacing;

  const isSaved = isMaskedSecret(value) && !isReplacing;

  return {
    isSaved,
    /** Replace was clicked, as opposed to a value arriving from a pasted credentials block. */
    isReplacing,
    /** The field holds, or is waiting for, a replacement of a saved secret, so there is something to cancel back to. */
    canCancel: !isSaved && !!savedValue,
    inputValue: value && !isMaskedSecret(value) ? value : '',
    startReplacing: () => setOwnIsReplacing(true),
    cancel: () => {
      setOwnIsReplacing(false);
      if (savedValue) onChange(savedValue);
    },
    onInputChange: (next: string) => onChange(next === '' && savedValue && !requireNewValue ? savedValue : next),
  };
}
