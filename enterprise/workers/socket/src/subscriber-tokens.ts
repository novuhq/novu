import type { IEnv } from './types';

const CACHE_TTL_MS = 60_000;
const MAX_CACHED_ENVIRONMENTS = 5000;
const REQUEST_TIMEOUT_MS = 5_000;

export const TOKEN_AUTH_METHOD = 'token';

export const SUBSCRIBER_TOKEN_REQUIRED = {
  error: 'subscriber_token_required',
  message:
    'This environment requires signed subscriber tokens. Sign the session with a subscriber token (tokenEndpoint or getToken).',
} as const;

// Resolved values only: a pending fetch belongs to the request that started it and must not be awaited by another
const requirements = new Map<string, { expiresAt: number; required: boolean }>();

async function fetchRequirement(apiUrl: string, token: string): Promise<boolean> {
  const response = await fetch(`${apiUrl}/v1/internal/subscriber-tokens-requirement`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}`);
  }

  const body = await response.json<{ data?: { required?: unknown } }>();

  return body.data?.required === true;
}

async function isRequired(apiUrl: string, environmentId: string, token: string): Promise<boolean> {
  const cached = requirements.get(environmentId);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.required;
  }

  const required = await fetchRequirement(apiUrl, token);
  requirements.delete(environmentId);
  requirements.set(environmentId, { expiresAt: Date.now() + CACHE_TTL_MS, required });

  if (requirements.size > MAX_CACHED_ENVIRONMENTS) {
    requirements.delete(requirements.keys().next().value as string);
  }

  return required;
}

export async function refusesSessionFailOpen(
  env: IEnv,
  { authMethod, environmentId, token }: { authMethod?: string; environmentId: string; token: string }
): Promise<boolean> {
  if (authMethod === TOKEN_AUTH_METHOD) {
    return false;
  }

  if (!env.API_URL) {
    console.warn('API_URL not configured, skipping the subscriber tokens requirement check');

    return false;
  }

  try {
    return await isRequired(env.API_URL, environmentId, token);
  } catch (error) {
    console.error('Failed to check the subscriber tokens requirement, accepting the session:', error);

    return false;
  }
}
