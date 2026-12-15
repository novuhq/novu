import { CredentialsKeyEnum, EmailProviderIdEnum, SmsProviderIdEnum } from '../types';
import { getUnusedSesAuthCredentialKeys } from './ses-auth-methods';
import { getUnusedTwilioAuthCredentialKeys } from './twilio-auth-methods';

/**
 * For a provider with more than one way to authenticate (`authMethod`): the credentials of the methods that are not
 * selected, which the form hides and the API doesn't store. Empty for every other provider.
 */
export function getUnusedAuthCredentialKeys(providerId: string, authMethod: string | undefined): CredentialsKeyEnum[] {
  if (providerId === SmsProviderIdEnum.Twilio) return getUnusedTwilioAuthCredentialKeys(authMethod);
  if (providerId === EmailProviderIdEnum.SES) return getUnusedSesAuthCredentialKeys(authMethod);

  return [];
}

/**
 * The credentials a new integration starts with in the dashboard to pick its authentication method: SES starts on
 * SMTP credentials, which can only send email. Integrations without `authMethod`, the API's default, keep using the
 * access key.
 */
export function getNewIntegrationAuthCredentials(providerId: string | undefined): Record<string, string> {
  if (providerId === EmailProviderIdEnum.SES) return { [CredentialsKeyEnum.AuthMethod]: 'smtp' };

  return {};
}
