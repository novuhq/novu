import { VerifyCredentialsStatusEnum } from '@novu/stateless';

/** nodemailer and Node error codes for a server that couldn't be reached or answered too late. */
const UNREACHABLE_SMTP_ERROR_CODES = new Set([
  'ECONNECTION',
  'ETIMEDOUT',
  'ESOCKET',
  'EDNS',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
]);

/**
 * Reads the error of a nodemailer `transporter.verify()`, which connects and logs in without sending anything.
 * - `EAUTH`: the server refused the login (e.g. SMTP 535), so the credentials were rejected.
 * - Connection errors and 4xx SMTP replies are transient.
 * - Anything else (TLS setup, protocol errors) is an answer we can't read as a verdict on the credentials.
 */
export function classifySmtpVerification(_httpStatus: number | undefined, error: unknown): VerifyCredentialsStatusEnum {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };

  if (code === 'EAUTH') return VerifyCredentialsStatusEnum.INVALID;

  if (typeof code === 'string' && UNREACHABLE_SMTP_ERROR_CODES.has(code)) {
    return VerifyCredentialsStatusEnum.UNREACHABLE;
  }

  if (typeof responseCode === 'number' && responseCode >= 400 && responseCode < 500) {
    return VerifyCredentialsStatusEnum.UNREACHABLE;
  }

  return VerifyCredentialsStatusEnum.INCONCLUSIVE;
}
