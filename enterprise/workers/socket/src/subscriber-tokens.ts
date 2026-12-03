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

export const SUBSCRIBER_TOKENS_REQUIREMENT_UNAVAILABLE = {
  error: 'subscriber_tokens_requirement_unavailable',
  message: 'Could not check whether this environment requires signed subscriber tokens. Retry shortly.',
} as const;

export type SessionCheck = 'accepted' | 'token_required' | 'requirement_unavailable';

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

  const { data } = await response.json<{ data?: { required?: unknown } }>();

  if (typeof data?.required !== 'boolean') {
    throw new Error(`unexpected requirement response: ${JSON.stringify(data)}`);
  }

  return data.required;
}

function remember(environmentId: string, required: boolean): void {
  requirements.delete(environmentId);
  requirements.set(environmentId, { expiresAt: Date.now() + CACHE_TTL_MS, required });

  if (requirements.size > MAX_CACHED_ENVIRONMENTS) {
    requirements.delete(requirements.keys().next().value as string);
  }
}

// Undefined when the requirement cannot be read
async function readRequirement(env: IEnv, environmentId: string, token: string): Promise<boolean | undefined> {
  const cached = requirements.get(environmentId);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.required;
  }

  try {
    if (!env.API_URL) {
      throw new Error('API_URL is not configured');
    }

    const required = await fetchRequirement(env.API_URL, token);
    remember(environmentId, required);

    return required;
  } catch (error) {
    console.error(`Failed to read the subscriber tokens requirement of ${environmentId}:`, error);

    return undefined;
  }
}

// Without a token, a session is accepted only when the environment is known not to require one
export async function checkSession(
  env: IEnv,
  { authMethod, environmentId, token }: { authMethod?: string; environmentId: string; token: string }
): Promise<SessionCheck> {
  if (authMethod === TOKEN_AUTH_METHOD) {
    return 'accepted';
  }

  const required = await readRequirement(env, environmentId, token);

  if (required === undefined) {
    return 'requirement_unavailable';
  }

  return required ? 'token_required' : 'accepted';
}
