import { useMemo, useState } from 'react';

/** Storage access throws in some private browsing modes and when the quota is full. */
function readDismissed(storageKey: string): boolean {
  try {
    return window.localStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

function writeDismissed(storageKey: string) {
  try {
    window.localStorage.setItem(storageKey, 'true');
  } catch {}
}

export function useDismissedFlag(storageKey: string | null): [boolean, () => void] {
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const isStored = useMemo(() => storageKey !== null && readDismissed(storageKey), [storageKey]);

  const dismiss = () => {
    if (storageKey === null) {
      return;
    }

    writeDismissed(storageKey);
    setDismissedKey(storageKey);
  };

  return [isStored || (storageKey !== null && dismissedKey === storageKey), dismiss];
}
