import { describe, expect, it, vi } from 'vitest';

import { type AgentSession, runSetup, SetupApiError, type SetupDeps, SetupError } from './setup';

const NOW = new Date('2026-12-16T12:00:00.000Z');
const EXPIRES_AT = new Date('2026-12-16T13:00:00.000Z');

function token(claims: Record<string, unknown> = {}) {
  const payload = {
    sub: 'user_1',
    organizationId: 'org_1',
    environmentId: 'env_dev',
    exp: EXPIRES_AT.getTime() / 1000,
    ...claims,
  };

  return `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
}

function deps(overrides: Partial<SetupDeps> = {}) {
  const saved: AgentSession[] = [];
  const fetchEnvironment = vi.fn<SetupDeps['fetchEnvironment']>(async () => ({ _id: 'env_dev', name: 'Development' }));

  return {
    saved,
    fetchEnvironment,
    deps: {
      fetchEnvironment,
      saveSession: (session: AgentSession) => saved.push(session),
      now: () => NOW,
      env: {},
      ...overrides,
    } as SetupDeps,
  };
}

async function failure(promise: Promise<unknown>): Promise<Error> {
  try {
    await promise;
  } catch (error) {
    return error as Error;
  }

  throw new Error('Expected the command to fail');
}

describe('novu init --onboarding', () => {
  it('checks the token with the API, keeps the session and says what the agent is signed in to', async () => {
    const { deps: d, saved, fetchEnvironment } = deps();
    const accessToken = token();

    const result = await runSetup({ token: accessToken }, d);

    expect(fetchEnvironment).toHaveBeenCalledWith({ apiUrl: 'https://api.novu.co', token: accessToken });
    expect(saved).toEqual([
      {
        token: accessToken,
        apiUrl: 'https://api.novu.co',
        organizationId: 'org_1',
        environmentId: 'env_dev',
        environmentName: 'Development',
        expiresAt: EXPIRES_AT.toISOString(),
      },
    ]);
    expect(result.lines[0]).toBe('Signed in to Novu.');
    expect(result.lines).toContain('Environment: Development (env_dev)');
    expect(result.lines).toContain(`Access ends: ${EXPIRES_AT.toISOString()}`);
  });

  it('never prints the token', async () => {
    const { deps: d } = deps();
    const accessToken = token();

    const result = await runSetup({ token: accessToken }, d);

    expect(result.lines.join('\n')).not.toContain(accessToken);
  });

  it('takes the token from NOVU_AGENT_TOKEN when no flag is given, and the flag wins over it', async () => {
    const fromEnv = token({ organizationId: 'org_env' });
    const fromFlag = token({ organizationId: 'org_flag' });

    const envOnly = deps({ env: { NOVU_AGENT_TOKEN: fromEnv } });
    expect((await runSetup({}, envOnly.deps)).session.organizationId).toBe('org_env');

    const both = deps({ env: { NOVU_AGENT_TOKEN: fromEnv } });
    expect((await runSetup({ token: fromFlag }, both.deps)).session.organizationId).toBe('org_flag');
  });

  it('follows the region, and an API URL override wins over it', async () => {
    const eu = deps();
    await runSetup({ token: token(), region: 'eu' }, eu.deps);
    expect(eu.fetchEnvironment).toHaveBeenCalledWith(expect.objectContaining({ apiUrl: 'https://eu.api.novu.co' }));

    const override = deps();
    await runSetup({ token: token(), region: 'eu', apiUrl: 'http://localhost:3000/' }, override.deps);
    expect(override.fetchEnvironment).toHaveBeenCalledWith(
      expect.objectContaining({ apiUrl: 'http://localhost:3000' })
    );
  });

  it('fails without calling the API when no token is given', async () => {
    const { deps: d, fetchEnvironment, saved } = deps();

    const error = await failure(runSetup({}, d));

    expect(error).toBeInstanceOf(SetupError);
    expect(error.message).toContain('No token given');
    expect(error.message).toContain('copy a new onboarding prompt');
    expect(fetchEnvironment).not.toHaveBeenCalled();
    expect(saved).toEqual([]);
  });

  it('fails without calling the API when the token is malformed or already expired', async () => {
    const malformed = deps();
    expect((await failure(runSetup({ token: 'not-a-token' }, malformed.deps))).message).toContain(
      'not in the expected format'
    );
    expect(malformed.fetchEnvironment).not.toHaveBeenCalled();

    const expired = deps();
    const error = await failure(runSetup({ token: token({ exp: NOW.getTime() / 1000 - 1 }) }, expired.deps));
    expect(error.message).toContain('expired at');
    expect(expired.fetchEnvironment).not.toHaveBeenCalled();
  });

  it('tells the agent to get a new prompt when the API refuses the token, and keeps nothing', async () => {
    const { deps: d, saved } = deps({
      fetchEnvironment: vi.fn(async () => {
        throw new SetupApiError('Unauthorized', 401);
      }),
    });

    const error = await failure(runSetup({ token: token() }, d));

    expect(error).toBeInstanceOf(SetupError);
    expect(error.message).toContain('did not accept the token');
    expect(error.message).toContain('copy a new onboarding prompt');
    expect(saved).toEqual([]);
  });

  it('reports an unreachable API as it is, without blaming the token', async () => {
    const { deps: d } = deps({
      fetchEnvironment: vi.fn(async () => {
        throw new SetupApiError('Could not reach the Novu API at https://api.novu.co: timeout');
      }),
    });

    const error = await failure(runSetup({ token: token() }, d));

    expect(error.message).toBe('Could not reach the Novu API at https://api.novu.co: timeout');
  });

  it('refuses an unknown region', async () => {
    const { deps: d } = deps();

    expect((await failure(runSetup({ token: token(), region: 'mars' }, d))).message).toContain('Unknown region');
  });
});
