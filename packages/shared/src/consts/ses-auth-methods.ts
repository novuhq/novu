import { CredentialsKeyEnum } from '../types';

/** Amazon SES: `smtp` sends through SES's SMTP interface with SMTP credentials instead of an IAM access key. */
export const SES_AUTH_METHODS = ['smtp'] as const;

export type SesAuthMethod = (typeof SES_AUTH_METHODS)[number];

/** Credentials of the SES authentication method that is not selected. */
export function getUnusedSesAuthCredentialKeys(authMethod: string | undefined): CredentialsKeyEnum[] {
  return authMethod === 'smtp'
    ? [CredentialsKeyEnum.ApiKey, CredentialsKeyEnum.SecretKey]
    : [CredentialsKeyEnum.User, CredentialsKeyEnum.Password, CredentialsKeyEnum.Host];
}

/** SES's SMTP endpoint in a region, which SMTP credentials made in the SES console sign in to. */
export function getSesSmtpHost(region: string): string {
  return `email-smtp.${region}.amazonaws.com`;
}

const AWS_REGION = '[a-z]{2,4}(?:-[a-z]+)+-\\d+';
/** SES's SMTP interface: `email-smtp.<region>.amazonaws.com`, or its FIPS endpoint. */
const SES_SMTP_HOST = new RegExp(`^email-smtp(?:-fips)?\\.${AWS_REGION}\\.amazonaws\\.com$`);
/** A Mail Manager SMTP ingress endpoint, e.g. `<id>.<…>.mail-manager-smtp.amazonaws.com`. */
const MAIL_MANAGER_SMTP_HOST = new RegExp(
  `^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.){1,5}mail-manager-smtp(?:\\.${AWS_REGION})?\\.amazonaws\\.(?:com|eu)$`
);

/**
 * Whether an SES integration may send to this SMTP host. Only AWS's own SMTP endpoints qualify, so the SES
 * integration can't be pointed at an arbitrary mail server the way Custom SMTP can.
 */
export function isAllowedSesSmtpHost(host: string): boolean {
  const normalized = host.trim().toLowerCase();

  return SES_SMTP_HOST.test(normalized) || MAIL_MANAGER_SMTP_HOST.test(normalized);
}
