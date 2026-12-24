import {
  CredentialsKeyEnum,
  EmailProviderIdEnum,
  type IProviderConfig,
  type ProvidersIdEnum,
  providers,
  SmsProviderIdEnum,
} from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { getApiKeyLink, PROVIDER_KEY_PAGES } from './provider-api-key-links';

function providerOf(id: ProvidersIdEnum): IProviderConfig {
  const provider = providers.find((candidate) => candidate.id === id);
  if (!provider) throw new Error(`No provider ${id}`);

  return provider;
}

describe('getApiKeyLink', () => {
  it('puts the link on the API key, named after the provider', () => {
    expect(getApiKeyLink(providerOf(EmailProviderIdEnum.SendGrid))).toEqual({
      credentialKey: CredentialsKeyEnum.ApiKey,
      url: 'https://app.sendgrid.com/settings/api_keys',
      label: 'SendGrid API keys',
    });
  });

  it('skips settings such as a domain for the first key-like credential', () => {
    expect(getApiKeyLink(providerOf(EmailProviderIdEnum.Mailgun))?.credentialKey).toBe(CredentialsKeyEnum.ApiKey);
    expect(getApiKeyLink(providerOf(SmsProviderIdEnum.Twilio))?.credentialKey).toBe(CredentialsKeyEnum.AccountSid);
  });

  it('has no link for a provider without a key page', () => {
    expect(getApiKeyLink(providerOf(EmailProviderIdEnum.CustomSMTP))).toBeNull();
    expect(getApiKeyLink(undefined)).toBeNull();
  });

  it.each(Object.entries(PROVIDER_KEY_PAGES))('%s links a credential the provider has, over https', (id, page) => {
    const provider = providerOf(id as ProvidersIdEnum);
    const link = getApiKeyLink(provider);

    expect(link).not.toBeNull();
    expect(provider.credentials.map((credential) => credential.key)).toContain(link?.credentialKey);
    expect(page?.url.startsWith('https://')).toBe(true);
  });
});
