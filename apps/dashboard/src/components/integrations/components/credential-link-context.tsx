import { createContext, useContext } from 'react';
import type { ProviderKeyLink } from './utils/provider-api-key-links';

/**
 * Set around a provider's credential fields: the field it names shows a link to the provider's page for that
 * credential ("SendGrid API keys ↗") on its label row.
 */
const CredentialLinkContext = createContext<ProviderKeyLink | null>(null);

export const CredentialLinkProvider = CredentialLinkContext.Provider;

/** The link for this credential, when it is the one the provider's key page is for. */
export function useCredentialLink(credentialKey: string): ProviderKeyLink | null {
  const link = useContext(CredentialLinkContext);

  return link?.credentialKey === credentialKey ? link : null;
}
