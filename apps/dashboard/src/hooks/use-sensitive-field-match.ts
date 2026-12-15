import { createSensitiveFieldMatcher, findSensitiveFieldInPath, isSensitiveFieldListInUse } from '@novu/shared';
import { useMemo } from 'react';
import { useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';

const NO_WORDS: string[] = [];

export type SensitivePropertyMatch = {
  /** The key that matched: the property's own name, or a parent's. */
  key: string;
  /** The sensitive field it matched. */
  word: string;
  /** Whether a parent matched, which makes everything inside it sensitive. */
  isInsideMatch: boolean;
};

/**
 * Whether a payload schema property is sensitive: the first key along its path, from the top-level property down to
 * its own name, that matches the organization's sensitive fields. The words come from the Data privacy settings
 * through the gate, so nothing is read where Data privacy isn't available. `isInUse` is false there and while no
 * setting uses the list: nothing about sensitive fields shows then.
 */
export function useSensitiveFieldMatch(propertyPath: readonly string[]): {
  isInUse: boolean;
  match: SensitivePropertyMatch | undefined;
} {
  const gate = useDataPrivacyGate();
  const words =
    gate.state === 'open' && isSensitiveFieldListInUse(gate.settings) ? gate.settings.sensitiveFields : NO_WORDS;
  const matcher = useMemo(() => createSensitiveFieldMatcher(words), [words]);
  const match = useMemo((): SensitivePropertyMatch | undefined => {
    const found = findSensitiveFieldInPath(propertyPath, matcher);

    if (!found) {
      return undefined;
    }

    const matchedIndex = found.path.length - 1;

    return { key: propertyPath[matchedIndex], word: found.word, isInsideMatch: matchedIndex < propertyPath.length - 1 };
  }, [propertyPath, matcher]);

  return { isInUse: words.length > 0, match };
}
