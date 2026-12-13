import { fromTemporaryCredentials } from '@aws-sdk/credential-providers';
import { getAwsRoleAccountId, getNovuAwsAccountId } from '@novu/shared';

/** What the AWS clients take as `credentials`: a key pair, or a function that resolves to one. */
type AwsCredentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string; expiration?: Date };
export type AwsCredentialsProvider = () => Promise<AwsCredentials>;

export type AwsRoleOptions = {
  /** The role in the customer's account that trusts Novu's. */
  roleArn: string;
  /** What the role's trust policy asks for as `sts:ExternalId`: the integration's organization ID. */
  externalId: string;
  region?: string;
  /** The most the session may do, whatever the role itself allows. */
  allowedActions: string[];
  /** Asks AWS again instead of reusing a session: for "Verify", which must see a trust policy changed just now. */
  isFresh?: boolean;
};

/** Novu couldn't get a session for the role. `isAccessDenied` is AWS saying the role doesn't trust this caller. */
export class AwsRoleAssumeError extends Error {
  override readonly name = 'AwsRoleAssumeError';

  constructor(
    message: string,
    readonly isAccessDenied: boolean,
    readonly httpStatusCode?: number
  ) {
    super(message);
  }
}

export const AWS_ROLE_NOT_ASSUMED_MESSAGE =
  'Novu couldn’t assume the IAM role. Check its trust policy: the Novu account as the principal, and your organization ID as the external ID.';

const SESSION_SECONDS = 3600;
/** A session this close to its end is replaced, so a send never starts with one about to lapse. */
const REFRESH_BEFORE_EXPIRY_MS = 5 * 60 * 1000;
/** Sessions kept at once. Past it, the ones nearest their end go first. */
const MAX_CACHED_SESSIONS = 2000;

type CachedSession = { credentials: Promise<AwsCredentials>; expiresAt?: number };

/**
 * Module-level: the factories build a new provider, and so a new AWS client, for every send. Without this each
 * message would cost an `AssumeRole`. Holds the pending request too, so sends that start together share one.
 * Sessions stay in this process's memory only.
 */
const sessions = new Map<string, CachedSession>();

/**
 * Credentials for an AWS client from an IAM role instead of an access key. Lazy: nothing is asked of AWS until the
 * client makes a request, so building a provider that only parses a webhook costs no call and can't fail here.
 */
export function awsRoleCredentials(options: AwsRoleOptions): AwsCredentialsProvider {
  return async () => {
    assertAssumable(options);
    if (options.isFresh) return assumeRole(options);

    const key = JSON.stringify([options.roleArn, options.externalId, options.region, options.allowedActions]);
    const cached = sessions.get(key);
    if (cached && !isEnding(cached)) return cached.credentials;

    const session: CachedSession = { credentials: assumeRole(options) };
    sessions.set(key, session);
    evictOverflow();

    try {
      const credentials = await session.credentials;
      session.expiresAt = credentials.expiration?.getTime() ?? Date.now() + SESSION_SECONDS * 1000;

      return credentials;
    } catch (error) {
      // A failure isn't kept: the next send asks again, in case the trust policy was fixed.
      if (sessions.get(key) === session) sessions.delete(key);

      throw error;
    }
  };
}

function assertAssumable({ roleArn, externalId }: AwsRoleOptions): void {
  const roleAccountId = getAwsRoleAccountId(roleArn);
  if (!roleAccountId) throw new AwsRoleAssumeError('The role ARN isn’t an IAM role ARN.', false);
  if (!externalId) throw new AwsRoleAssumeError('The integration has no organization to assume the role for.', false);

  const novuAccountId = getNovuAwsAccountId();
  if (!novuAccountId) {
    throw new AwsRoleAssumeError('IAM role authentication isn’t available on this installation.', false);
  }
  // A role in Novu's own account would be assumed with Novu's own standing there, not a customer's.
  if (roleAccountId === novuAccountId) {
    throw new AwsRoleAssumeError('The role must be in your own AWS account.', false);
  }
}

async function assumeRole({ roleArn, externalId, region, allowedActions }: AwsRoleOptions): Promise<AwsCredentials> {
  try {
    return await fromTemporaryCredentials({
      params: {
        RoleArn: roleArn,
        ExternalId: externalId,
        RoleSessionName: 'novu',
        DurationSeconds: SESSION_SECONDS,
        Policy: JSON.stringify({
          Version: '2012-10-17',
          Statement: [{ Effect: 'Allow', Action: allowedActions, Resource: '*' }],
        }),
      },
      clientConfig: region ? { region } : undefined,
    })();
  } catch (error) {
    const { name, Code, $metadata } = (error ?? {}) as {
      name?: string;
      Code?: string;
      $metadata?: { httpStatusCode?: number };
    };
    const isAccessDenied = [name, Code].some((value) => value === 'AccessDenied' || value === 'AccessDeniedException');

    // AWS's own message names the caller's ARN, which is Novu's, so it never leaves here.
    throw new AwsRoleAssumeError(
      isAccessDenied ? AWS_ROLE_NOT_ASSUMED_MESSAGE : 'Novu couldn’t reach AWS to assume the IAM role.',
      isAccessDenied,
      $metadata?.httpStatusCode
    );
  }
}

function isEnding(session: CachedSession): boolean {
  return session.expiresAt !== undefined && session.expiresAt - Date.now() < REFRESH_BEFORE_EXPIRY_MS;
}

function evictOverflow(): void {
  if (sessions.size <= MAX_CACHED_SESSIONS) return;

  for (const [key, session] of sessions) {
    if (isEnding(session)) sessions.delete(key);
  }

  // Still over: a Map keeps insertion order, so the first keys are the oldest sessions.
  for (const key of sessions.keys()) {
    if (sessions.size <= MAX_CACHED_SESSIONS) break;
    sessions.delete(key);
  }
}

export function isAwsRoleAssumeError(error: unknown): error is AwsRoleAssumeError {
  return (error as { name?: string } | null)?.name === 'AwsRoleAssumeError';
}

/** For tests. */
export function clearAwsRoleCredentialsCache(): void {
  sessions.clear();
}
