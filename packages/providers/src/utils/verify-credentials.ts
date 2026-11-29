import {
  ICheckIntegrationResponse,
  IEmailOptions,
  IVerifyCredentialsResponse,
  VerifyCredentialsStatusEnum,
} from '@novu/stateless';

/** Credential checks are interactive (a user clicked "Verify integration"), so they get a short cap. */
export const VERIFY_CREDENTIALS_TIMEOUT_MS = 10_000;

type VerifyCredentialsClassifier = (
  httpStatus: number | undefined,
  error: unknown
) => VerifyCredentialsStatusEnum | undefined;

/** What a credentials check says for each outcome, for every provider and channel. */
export const VERIFY_CREDENTIALS_MESSAGES: Record<VerifyCredentialsStatusEnum, string> = {
  [VerifyCredentialsStatusEnum.VALID]: 'The provider accepted these credentials.',
  [VerifyCredentialsStatusEnum.INVALID]: 'The provider rejected these credentials.',
  [VerifyCredentialsStatusEnum.UNREACHABLE]: "Couldn't reach the provider to check these credentials.",
  [VerifyCredentialsStatusEnum.INCONCLUSIVE]: "The provider answered, but these credentials couldn't be confirmed.",
};

/**
 * Reads the HTTP status off the error shapes our provider SDKs throw:
 * axios (`response.status`), Twilio `RestException` (`status`), Vonage `VetchError` (`response.status` / numeric `code`).
 */
export function getErrorHttpStatus(error: unknown): number | undefined {
  if (!error || typeof error !== 'object') return undefined;

  const candidate = error as {
    response?: { status?: unknown };
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
  };
  const values = [candidate.response?.status, candidate.status, candidate.statusCode, candidate.code];

  for (const value of values) {
    const status = typeof value === 'string' ? Number(value) : value;

    if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status < 600) {
      return status;
    }
  }

  return undefined;
}

/**
 * Default mapping from an HTTP status to a verification outcome:
 * - 401 → INVALID (the key is unknown or revoked)
 * - no status (timeout / DNS / network), 408, 429, 5xx → UNREACHABLE (transient, retry)
 * - anything else, 403 included → INCONCLUSIVE (an answer we can't interpret)
 */
export function classifyHttpStatus(httpStatus: number | undefined): VerifyCredentialsStatusEnum {
  if (httpStatus === undefined || httpStatus === 408 || httpStatus === 429 || httpStatus >= 500) {
    return VerifyCredentialsStatusEnum.UNREACHABLE;
  }

  if (httpStatus === 401) return VerifyCredentialsStatusEnum.INVALID;

  return VerifyCredentialsStatusEnum.INCONCLUSIVE;
}

export function verifyCredentialsResponse(status: VerifyCredentialsStatusEnum): IVerifyCredentialsResponse {
  return { status, message: VERIFY_CREDENTIALS_MESSAGES[status] };
}

/**
 * Runs a read-only request and turns its outcome into a {@link IVerifyCredentialsResponse}.
 * Messages are fixed strings on purpose: upstream errors can carry request URLs or keys, so they never reach the user.
 * `classify` lets a provider override the default mapping for answers it documents differently (e.g. Telegram's 404);
 * returning `undefined` falls back to the default.
 */
export async function verifyCredentialsWith(
  request: () => Promise<unknown>,
  classify?: VerifyCredentialsClassifier
): Promise<IVerifyCredentialsResponse> {
  try {
    await request();

    return verifyCredentialsResponse(VerifyCredentialsStatusEnum.VALID);
  } catch (error) {
    const httpStatus = getErrorHttpStatus(error);

    return verifyCredentialsResponse(classify?.(httpStatus, error) ?? classifyHttpStatus(httpStatus));
  }
}

/** The test email an email provider's `checkIntegration` sends. */
export const CHECK_INTEGRATION_EMAIL: IEmailOptions = {
  html: '<div>checking integration</div>',
  subject: 'Checking Integration',
  to: ['no-reply@novu.co'],
};

/**
 * For an email provider with no read-only call to check its credentials: runs its `checkIntegration`, which
 * sends {@link CHECK_INTEGRATION_EMAIL}.
 * - A failure is inconclusive, never invalid: these checks also fail for request errors (bad sender, unverified
 *   domain), so a failure doesn't prove the key was rejected.
 * - The check's message is dropped: it carries raw provider errors, which must not reach the user.
 */
export async function verifyCredentialsWithTestEmail(
  checkIntegration: (options: IEmailOptions) => Promise<ICheckIntegrationResponse>
): Promise<IVerifyCredentialsResponse> {
  try {
    const result = await checkIntegration(CHECK_INTEGRATION_EMAIL);

    return verifyCredentialsResponse(
      result?.success ? VerifyCredentialsStatusEnum.VALID : VerifyCredentialsStatusEnum.INCONCLUSIVE
    );
  } catch {
    return verifyCredentialsResponse(VerifyCredentialsStatusEnum.UNREACHABLE);
  }
}
