import { createContext, useContext } from 'react';

type CredentialsReplacement = {
  isReplacing: boolean;
  /** The new credentials are being checked with the provider; the secrets being checked are locked meanwhile. */
  isVerifying?: boolean;
  /** They passed the check and are being saved. */
  isSaving?: boolean;
  /** The provider the credentials are checked with, e.g. "SendGrid". */
  providerName?: string;
};

/**
 * Set around a group of credentials that is replaced as one, such as an access key ID and its secret: the saved
 * secrets show as read-only masks without a Replace of their own, and all become editable together.
 */
const CredentialsReplacementContext = createContext<CredentialsReplacement | null>(null);

export const CredentialsReplacementProvider = CredentialsReplacementContext.Provider;

export function useCredentialsReplacement() {
  return useContext(CredentialsReplacementContext);
}

/** A credential's name inside a sentence: "secret access key", keeping acronyms such as "API" and "ID". */
export function credentialNoun(displayName: string): string {
  return displayName
    .split(' ')
    .map((word) => (word.length > 1 && word === word.toUpperCase() ? word : word.toLowerCase()))
    .join(' ');
}
