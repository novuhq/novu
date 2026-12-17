import { ApiAuthSchemeEnum } from '@novu/shared';
import { CloudRegionEnum } from '../dev/enums';
import { resolveRegionUrls } from '../dev/resolve-region-urls';
import { createNovuAxios, extractNovuApiMessage, unwrapNovuApiData } from '../shared/novu-http';
import { type AgentTokenClaims, InvalidAgentTokenError, readAgentTokenClaims } from './agent-token';

export const AGENT_TOKEN_ENV = 'NOVU_AGENT_TOKEN';

const NEW_PROMPT_HINT =
  'Ask the user to copy a new onboarding prompt from the Novu dashboard, then run this command again.';

export type SetupCommandOptions = {
  token?: string;
  apiUrl?: string;
  region?: string;
};

/** What later commands need to act with the token: where to send it, and until when it works. */
export type AgentSession = {
  token: string;
  apiUrl: string;
  organizationId: string;
  environmentId: string;
  environmentName?: string;
  expiresAt: string;
};

export type SetupDeps = {
  /** Reads the environment the token acts in. Rejects with `SetupApiError` when the API refuses it. */
  fetchEnvironment: (input: { apiUrl: string; token: string }) => Promise<{ _id: string; name?: string }>;
  saveSession: (session: AgentSession) => void;
  now: () => Date;
  env: Record<string, string | undefined>;
};

export class SetupApiError extends Error {
  constructor(
    message: string,
    readonly status?: number
  ) {
    super(message);
  }
}

/** A failure the agent can act on: `message` says what went wrong and what to do next. */
export class SetupError extends Error {}

export type SetupResult = { session: AgentSession; lines: string[] };

/**
 * The first command a coding agent runs from the setup prompt. It checks the token the prompt carries against
 * the API, keeps it for the commands that follow, and says what the agent is now signed in to. It never asks
 * a question, so it works where nobody is at the keyboard.
 */
export async function runSetup(options: SetupCommandOptions, deps: SetupDeps): Promise<SetupResult> {
  const token = (options.token ?? deps.env[AGENT_TOKEN_ENV])?.trim();
  if (!token) {
    throw new SetupError(`No token given. Pass --token <token> or set ${AGENT_TOKEN_ENV}. ${NEW_PROMPT_HINT}`);
  }

  let claims: AgentTokenClaims;
  try {
    claims = readAgentTokenClaims(token);
  } catch (error) {
    if (error instanceof InvalidAgentTokenError) {
      throw new SetupError(`${error.message} ${NEW_PROMPT_HINT}`);
    }
    throw error;
  }

  if (claims.expiresAt.getTime() <= deps.now().getTime()) {
    throw new SetupError(`The token expired at ${claims.expiresAt.toISOString()}. ${NEW_PROMPT_HINT}`);
  }

  const apiUrl = resolveApiUrl(options, deps.env);

  let environment: { _id: string; name?: string };
  try {
    environment = await deps.fetchEnvironment({ apiUrl, token });
  } catch (error) {
    if (error instanceof SetupApiError && (error.status === 401 || error.status === 403)) {
      throw new SetupError(`Novu did not accept the token (${error.message}). ${NEW_PROMPT_HINT}`);
    }
    throw new SetupError(error instanceof Error ? error.message : String(error));
  }

  const session: AgentSession = {
    token,
    apiUrl,
    organizationId: claims.organizationId,
    environmentId: environment._id,
    environmentName: environment.name,
    expiresAt: claims.expiresAt.toISOString(),
  };
  deps.saveSession(session);

  return {
    session,
    lines: [
      'Signed in to Novu.',
      `Environment: ${environment.name ?? 'Development'} (${environment._id})`,
      `Organization: ${claims.organizationId}`,
      `API: ${apiUrl}`,
      `Access ends: ${session.expiresAt}`,
      'Next: continue with the next step of your onboarding prompt.',
    ],
  };
}

function resolveApiUrl(options: SetupCommandOptions, env: Record<string, string | undefined>): string {
  const region = options.region?.trim().toLowerCase() || CloudRegionEnum.US;
  if (!Object.values(CloudRegionEnum).includes(region as CloudRegionEnum)) {
    throw new SetupError(
      `Unknown region "${options.region}". Use one of: ${Object.values(CloudRegionEnum).join(', ')}.`
    );
  }

  return resolveRegionUrls(region as CloudRegionEnum, { apiUrl: options.apiUrl ?? env.NOVU_API_URL }).apiUrl;
}

export async function fetchAgentEnvironment(input: {
  apiUrl: string;
  token: string;
}): Promise<{ _id: string; name?: string }> {
  const client = createNovuAxios({
    apiUrl: input.apiUrl,
    headers: { Authorization: `${ApiAuthSchemeEnum.AGENT} ${input.token}` },
    timeoutMs: 30_000,
  });

  let response: { status: number; data: unknown };
  try {
    response = await client.get('/v1/environments/me', { validateStatus: () => true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new SetupApiError(`Could not reach the Novu API at ${input.apiUrl}: ${reason}`);
  }

  if (response.status >= 400) {
    const message = extractNovuApiMessage(response.data) ?? `status ${response.status}`;
    throw new SetupApiError(
      response.status === 401 || response.status === 403
        ? message
        : `The Novu API at ${input.apiUrl} answered ${response.status}: ${message}`,
      response.status
    );
  }

  return unwrapNovuApiData<{ _id: string; name?: string }>(response.data);
}
