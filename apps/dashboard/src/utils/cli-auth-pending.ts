import { CLI_AUTH_PROJECT_PARAM, CLI_DEVICE_SESSION_NAME_NOVU_SETUP, sanitizeCliAuthProjectName } from '@novu/shared';
import { ONBOARDING_SESSION_ID_PARAM } from '@/utils/onboarding-session-id';
import { readClerkRedirectUrlParam } from '@/utils/product-auth-urls';
import { ROUTES } from '@/utils/routes';

const STORAGE_KEY = 'pendingCliAuth';

const NEW_ORGANIZATION_STORAGE_KEY = 'cliAuthNewOrganization';

const DEVICE_CODE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;

export type PendingCliAuth = {
  deviceCode: string;
  name: string | null;
  onboardingSessionId?: string | null;
  /** Name of the project the CLI runs in, for the screens of the agent setup sign-in. Already a plain name. */
  project?: string | null;
};

function isValidDeviceCode(deviceCode: string | null | undefined): deviceCode is string {
  if (!deviceCode) {
    return false;
  }

  return DEVICE_CODE_PATTERN.test(deviceCode);
}

function isCliAuthPath(pathname: string): boolean {
  return pathname === ROUTES.CLI_AUTH;
}

function isCliAuthReturnUrl(url: string): boolean {
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://local');

    return isCliAuthPath(parsed.pathname);
  } catch {
    return false;
  }
}

function parseCliAuthFromUrl(url: string): PendingCliAuth | null {
  try {
    const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://local');

    if (!isCliAuthPath(parsed.pathname)) {
      return null;
    }

    const deviceCode = parsed.searchParams.get('device_code');

    if (!isValidDeviceCode(deviceCode)) {
      return null;
    }

    const onboardingSessionId = parsed.searchParams.get(ONBOARDING_SESSION_ID_PARAM)?.trim();

    return {
      deviceCode,
      name: parsed.searchParams.get('name'),
      onboardingSessionId: onboardingSessionId || null,
      project: sanitizeCliAuthProjectName(parsed.searchParams.get(CLI_AUTH_PROJECT_PARAM)) ?? null,
    };
  } catch {
    return null;
  }
}

export function storePendingCliAuthFromPath(pathname: string, search = ''): boolean {
  if (!isCliAuthPath(pathname)) {
    return false;
  }

  const parsed = parseCliAuthFromUrl(`${pathname}${search}`);

  if (!parsed) {
    return false;
  }

  storePendingCliAuth(parsed);

  return true;
}

export function storePendingCliAuth(pending: PendingCliAuth | string, name?: string | null): void {
  if (typeof window === 'undefined') {
    return;
  }

  const resolved: PendingCliAuth =
    typeof pending === 'string'
      ? {
          deviceCode: pending,
          name: name ?? null,
        }
      : pending;

  if (!isValidDeviceCode(resolved.deviceCode)) {
    return;
  }

  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(resolved));
}

function readPendingCliAuth(): PendingCliAuth | null {
  if (typeof window === 'undefined') {
    return null;
  }

  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);

    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<PendingCliAuth>;

    if (!isValidDeviceCode(parsed.deviceCode)) {
      return null;
    }

    return {
      deviceCode: parsed.deviceCode,
      name: typeof parsed.name === 'string' ? parsed.name : null,
      onboardingSessionId: typeof parsed.onboardingSessionId === 'string' ? parsed.onboardingSessionId : null,
      project: sanitizeCliAuthProjectName(parsed.project) ?? null,
    };
  } catch {
    return null;
  }
}

export function clearPendingCliAuth(): void {
  if (typeof window === 'undefined') {
    return;
  }

  sessionStorage.removeItem(STORAGE_KEY);
  sessionStorage.removeItem(NEW_ORGANIZATION_STORAGE_KEY);
}

function buildCliAuthUrl(pending: PendingCliAuth): string {
  const params = new URLSearchParams();
  params.set('device_code', pending.deviceCode);

  if (pending.name) {
    params.set('name', pending.name);
  }

  if (pending.onboardingSessionId) {
    params.set(ONBOARDING_SESSION_ID_PARAM, pending.onboardingSessionId);
  }

  if (pending.project) {
    params.set(CLI_AUTH_PROJECT_PARAM, pending.project);
  }

  return `${ROUTES.CLI_AUTH}?${params.toString()}`;
}

export function resolvePendingCliAuthReturnUrl(): string | null {
  const pending = readPendingCliAuth();

  if (!pending) {
    return null;
  }

  return buildCliAuthUrl(pending);
}

export function parseCliAuthReturnFromSearchParams(searchParams?: URLSearchParams): PendingCliAuth | null {
  const redirectUrl = readClerkRedirectUrlParam(searchParams);

  if (!redirectUrl || !isCliAuthReturnUrl(redirectUrl)) {
    return null;
  }

  return parseCliAuthFromUrl(redirectUrl);
}

export function buildCliAuthReturnUrlFromSearchParams(searchParams?: URLSearchParams): string | null {
  const pending = parseCliAuthReturnFromSearchParams(searchParams);

  if (!pending) {
    return null;
  }

  return buildCliAuthUrl(pending);
}

export function readCliAuthReturnUrl(searchParams?: URLSearchParams): string | null {
  const pending = parseCliAuthReturnFromSearchParams(searchParams);

  if (!pending) {
    return null;
  }

  storePendingCliAuth(pending);

  return buildCliAuthUrl(pending);
}

export function appendRedirectUrlParam(url: string, redirectUrl: string): string {
  const parsed = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://local');
  parsed.searchParams.set('redirect_url', redirectUrl);

  return parsed.toString();
}

/** True for the sign-in of `novu init`, where a coding agent sets up Novu: it has its own screens. */
export function isCliSetupSignIn(name: string | null | undefined): boolean {
  return name === CLI_DEVICE_SESSION_NAME_NOVU_SETUP;
}

/** The agent setup sign-in this tab is in the middle of, or `null`. */
export function readPendingCliSetupSignIn(): PendingCliAuth | null {
  const pending = readPendingCliAuth();

  return pending && isCliSetupSignIn(pending.name) ? pending : null;
}

/** The agent setup sign-in that a sign-in or sign-up page returns to, read from its `redirect_url`, or `null`. */
export function parseCliSetupSignInFromSearch(search: string): PendingCliAuth | null {
  const pending = parseCliAuthReturnFromSearchParams(new URLSearchParams(search));

  return pending && isCliSetupSignIn(pending.name) ? pending : null;
}

/** What the agent is doing, as the sign-in screens say it. */
export function describeCliSetupProject(project: string | null | undefined): string {
  return `Your coding agent is setting up Novu in ${project || 'your project'}.`;
}

/**
 * Remembers that this sign-in created the organization, so its approval needs no second click: the organization
 * is new and empty, and the user signed up on a page that said what the agent does. An organization that existed
 * before is never marked, and its member approves on the confirm card.
 */
export function markCliAuthNewOrganization(deviceCode: string, externalOrganizationId: string): void {
  if (typeof window === 'undefined') return;

  sessionStorage.setItem(NEW_ORGANIZATION_STORAGE_KEY, JSON.stringify({ deviceCode, externalOrganizationId }));
}

export function isCliAuthNewOrganization(deviceCode: string, externalOrganizationId: string): boolean {
  if (typeof window === 'undefined') return false;

  try {
    const marked = JSON.parse(sessionStorage.getItem(NEW_ORGANIZATION_STORAGE_KEY) ?? 'null');

    return marked?.deviceCode === deviceCode && marked?.externalOrganizationId === externalOrganizationId;
  } catch {
    return false;
  }
}

function hasPendingCliAuth(): boolean {
  return readPendingCliAuth() !== null;
}
