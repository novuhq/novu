import type { ConfigService } from '../../services';
import type { OnboardingSession } from './setup';

/** The session `novu init --onboarding` saved, or nothing when there is none or it can't be read. */
export function readOnboardingSession(config: Pick<ConfigService, 'getValue'>): OnboardingSession | undefined {
  const raw = config.getValue('onboardingSession');
  if (typeof raw !== 'string' || !raw) {
    return undefined;
  }

  try {
    const session = JSON.parse(raw) as Partial<OnboardingSession> | null;
    if (!session || typeof session.secretKey !== 'string' || !session.secretKey) {
      return undefined;
    }
    if (typeof session.apiUrl !== 'string' || !session.apiUrl) {
      return undefined;
    }

    return session as OnboardingSession;
  } catch {
    return undefined;
  }
}

export type CredentialsInput = {
  /** The secret key from a flag or from `NOVU_SECRET_KEY`. */
  secretKey?: string;
  /** The API URL the caller chose with a flag, an environment variable or a region. Leave unset for a default. */
  apiUrl?: string;
};

/**
 * The saved session's credentials, for a command that got no secret key. A secret key the caller supplied always
 * wins. The saved key only works on the API it was issued by, so a caller who chose another API gets nothing.
 */
export function savedSessionCredentials(
  input: CredentialsInput,
  session: OnboardingSession | undefined
): OnboardingSession | undefined {
  if (!session || input.secretKey?.trim()) {
    return undefined;
  }

  const chosenApiUrl = input.apiUrl?.trim();
  if (chosenApiUrl && normalizeUrl(chosenApiUrl) !== normalizeUrl(session.apiUrl)) {
    return undefined;
  }

  return session;
}

/** One line that says which environment a command is about to act in. It never includes the secret key. */
export function describeSavedSession(session: OnboardingSession): string {
  const environment = session.environmentName ?? 'Development';

  return `Using the Novu sign-in saved by \`novu init --onboarding\`: ${environment} (${session.environmentId}) at ${session.apiUrl}.`;
}

/** Host and scheme compare without case, the path keeps its case, and a trailing slash does not count. */
function normalizeUrl(url: string): string {
  try {
    const parsed = new URL(url);

    return `${parsed.protocol}//${parsed.host}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`;
  } catch {
    return url.replace(/\/+$/, '');
  }
}
