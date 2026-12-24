import { CredentialsKeyEnum } from '@novu/shared';

/**
 * How an SMTP connection is protected: upgraded with STARTTLS, TLS from the first byte, upgraded only when the
 * server offers it ("auto", all three switches off), or not at all.
 */
export type SmtpEncryption = 'starttls' | 'ssl' | 'auto' | 'none';

type EncryptionFlag = CredentialsKeyEnum.Secure | CredentialsKeyEnum.RequireTls | CredentialsKeyEnum.IgnoreTls;

/**
 * The three TLS switches of a Custom SMTP integration, as the one choice people make. Strings, as the form types
 * every credential; the API turns them into the booleans the integration stores.
 */
export const SMTP_ENCRYPTION_FLAGS: Record<SmtpEncryption, Record<EncryptionFlag, 'true' | 'false'>> = {
  starttls: {
    [CredentialsKeyEnum.Secure]: 'false',
    [CredentialsKeyEnum.RequireTls]: 'true',
    [CredentialsKeyEnum.IgnoreTls]: 'false',
  },
  ssl: {
    [CredentialsKeyEnum.Secure]: 'true',
    [CredentialsKeyEnum.RequireTls]: 'false',
    [CredentialsKeyEnum.IgnoreTls]: 'false',
  },
  auto: {
    [CredentialsKeyEnum.Secure]: 'false',
    [CredentialsKeyEnum.RequireTls]: 'false',
    [CredentialsKeyEnum.IgnoreTls]: 'false',
  },
  none: {
    [CredentialsKeyEnum.Secure]: 'false',
    [CredentialsKeyEnum.RequireTls]: 'false',
    [CredentialsKeyEnum.IgnoreTls]: 'true',
  },
};

/** The port each mode usually runs on. */
export const SMTP_ENCRYPTION_PORTS: Record<SmtpEncryption, string> = {
  starttls: '587',
  ssl: '465',
  auto: '587',
  none: '25',
};

/** What the Custom SMTP setup starts with: STARTTLS on port 587, which most SMTP servers take. */
export const CUSTOM_SMTP_DEFAULT_CREDENTIALS: Record<string, string> = {
  [CredentialsKeyEnum.Port]: SMTP_ENCRYPTION_PORTS.starttls,
  ...SMTP_ENCRYPTION_FLAGS.starttls,
};
