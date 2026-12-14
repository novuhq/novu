import { describe, expect, it } from 'vitest';
import { CredentialsKeyEnum, EmailProviderIdEnum, SmsProviderIdEnum } from '../types';
import { getUnusedAuthCredentialKeys } from './provider-auth-methods';
import { getSesSmtpHost, getUnusedSesAuthCredentialKeys, isAllowedSesSmtpHost } from './ses-auth-methods';

describe('ses-auth-methods', () => {
  it('drops the SMTP credentials for the default access key method', () => {
    expect(getUnusedSesAuthCredentialKeys(undefined)).toEqual([
      CredentialsKeyEnum.User,
      CredentialsKeyEnum.Password,
      CredentialsKeyEnum.Host,
    ]);
  });

  it('drops the access key for the smtp method', () => {
    expect(getUnusedSesAuthCredentialKeys('smtp')).toEqual([CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.SecretKey]);
  });

  it('builds the region’s SES SMTP endpoint', () => {
    expect(getSesSmtpHost('eu-west-1')).toBe('email-smtp.eu-west-1.amazonaws.com');
  });

  it.each([
    'email-smtp.us-east-1.amazonaws.com',
    'email-smtp-fips.us-east-1.amazonaws.com',
    'email-smtp.us-gov-west-1.amazonaws.com',
    'EMAIL-SMTP.eu-central-1.amazonaws.com',
    'inp-abc123.fips.wmjb.mail-manager-smtp.amazonaws.com',
    'inp-abc123.mail-manager-smtp.eusc-de-east-1.amazonaws.eu',
  ])('allows the AWS SMTP endpoint %s', (host) => {
    expect(isAllowedSesSmtpHost(host)).toBe(true);
  });

  it.each([
    'smtp.example.com',
    'email-smtp.us-east-1.amazonaws.com.evil.com',
    'evil.com#email-smtp.us-east-1.amazonaws.com',
    'email-smtp.localhost.amazonaws.com',
    'mail-manager-smtp.amazonaws.com',
    'x.mail-manager-smtp.amazonaws.com.attacker.io',
    '10.0.0.1',
    '',
  ])('rejects %s', (host) => {
    expect(isAllowedSesSmtpHost(host)).toBe(false);
  });

  it('picks the unused credentials by provider', () => {
    expect(getUnusedAuthCredentialKeys(EmailProviderIdEnum.SES, 'smtp')).toEqual([
      CredentialsKeyEnum.ApiKey,
      CredentialsKeyEnum.SecretKey,
    ]);
    expect(getUnusedAuthCredentialKeys(SmsProviderIdEnum.Twilio, 'apiKey')).toEqual([CredentialsKeyEnum.Token]);
    expect(getUnusedAuthCredentialKeys(EmailProviderIdEnum.SendGrid, 'smtp')).toEqual([]);
  });
});
