import {
  createSensitiveFieldMatcher,
  findSensitiveFieldInPath,
  isSensitiveFieldListInUse,
  type SensitiveFieldMatcher,
} from '@novu/shared';
import { createContext, useContext, useMemo } from 'react';
import { useCanChangeDataPrivacy, useDataPrivacyGate } from '@/hooks/use-data-privacy-gate';

const NO_WORDS: string[] = [];

/** The organization's sensitive fields, as every property of one schema editor reads them. */
export type SensitiveFieldList = {
  matcher: SensitiveFieldMatcher;
  /**
   * False where Data privacy isn't available and while no setting uses the list or it's empty: nothing about sensitive
   * fields shows then.
   */
  isInUse: boolean;
  /** Whether the member can change the list, which Settings then links to. */
  canManage: boolean;
};

export const SensitiveFieldListContext = createContext<SensitiveFieldList>({
  matcher: createSensitiveFieldMatcher(NO_WORDS),
  isInUse: false,
  canManage: false,
});

/**
 * The sensitive fields for a whole schema editor, resolved once and handed to its properties through
 * `SensitiveFieldListContext`, so a long schema reads the gate once rather than once per property. The words come from
 * the Data privacy settings through the gate, so nothing is read where Data privacy isn't available.
 */
export function useSensitiveFieldList(): SensitiveFieldList {
  const gate = useDataPrivacyGate();
  const canManage = useCanChangeDataPrivacy();
  const words =
    gate.state === 'open' && isSensitiveFieldListInUse(gate.settings) ? gate.settings.sensitiveFields : NO_WORDS;

  return useMemo(
    () => ({ matcher: createSensitiveFieldMatcher(words), isInUse: words.length > 0, canManage }),
    [words, canManage]
  );
}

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
 * its own name, that matches the organization's sensitive fields. Reads the list its schema editor resolved.
 */
export function useSensitiveFieldMatch(
  propertyPath: readonly string[]
): Omit<SensitiveFieldList, 'matcher'> & { match: SensitivePropertyMatch | undefined } {
  const { matcher, isInUse, canManage } = useContext(SensitiveFieldListContext);
  const match = useMemo((): SensitivePropertyMatch | undefined => {
    const found = findSensitiveFieldInPath(propertyPath, matcher);

    if (!found) {
      return undefined;
    }

    const matchedIndex = found.path.length - 1;

    return { key: propertyPath[matchedIndex], word: found.word, isInsideMatch: matchedIndex < propertyPath.length - 1 };
  }, [propertyPath, matcher]);

  return { isInUse, canManage, match };
}
