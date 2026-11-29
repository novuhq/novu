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
 * - 4xx SMTP replies and connection errors are transient. This is checked first: nodemailer also tags a temporary
 *   AUTH reply (e.g. Office 365's `421 4.3.2 Service not active`) as `EAUTH`.
 * - Otherwise `EAUTH` means the server refused the login (e.g. SMTP 535), so the credentials were rejected.
 * - Anything else (TLS setup, protocol errors) is an answer we can't read as a verdict on the credentials.
 */
export function classifySmtpVerification(_httpStatus: number | undefined, error: unknown): VerifyCredentialsStatusEnum {
  const { code, responseCode } = (error ?? {}) as { code?: unknown; responseCode?: unknown };

  if (typeof responseCode === 'number' && responseCode >= 400 && responseCode < 500) {
    return VerifyCredentialsStatusEnum.UNREACHABLE;
  }

  if (typeof code === 'string' && UNREACHABLE_SMTP_ERROR_CODES.has(code)) {
    return VerifyCredentialsStatusEnum.UNREACHABLE;
  }

  if (code === 'EAUTH') return VerifyCredentialsStatusEnum.INVALID;

  return VerifyCredentialsStatusEnum.INCONCLUSIVE;
}
