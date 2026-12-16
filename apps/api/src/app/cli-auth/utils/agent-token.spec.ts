import { createHmac } from 'node:crypto';
import { AGENT_AUTH_AUDIENCE, AGENT_AUTH_TOKEN_TTL_SECONDS } from '@novu/shared';
import { expect } from 'chai';

import { buildAgentAuthUrl, isAgentAuthEnabled, mintAgentToken } from './agent-token';

const ENV_KEYS = [
  'NOVU_AGENT_AUTH_SECRET',
  'NOVU_ENTERPRISE',
  'EE_AUTH_PROVIDER',
  'DASHBOARD_URL',
  'FRONT_BASE_URL',
] as const;

describe('agent token', () => {
  const previous: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ENV_KEYS) {
      previous[key] = process.env[key];
    }
    process.env.NOVU_AGENT_AUTH_SECRET = 'agent-secret-for-tests';
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.EE_AUTH_PROVIDER;
  });

  afterEach(() => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous[key];
      }
    }
  });

  it('mints a signed token for one member, organization and environment that expires after the TTL', () => {
    const { accessToken, accessTokenExpiresAt } = mintAgentToken({
      userId: 'user_1',
      organizationId: 'org_1',
      environmentId: 'env_dev',
      nowSeconds: 1_800_000_000,
    });

    const [header, payload, signature] = accessToken.split('.');
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).to.deep.equal({
      sub: 'user_1',
      organizationId: 'org_1',
      environmentId: 'env_dev',
      aud: AGENT_AUTH_AUDIENCE,
      iat: 1_800_000_000,
      exp: 1_800_000_000 + AGENT_AUTH_TOKEN_TTL_SECONDS,
    });
    expect(signature).to.equal(
      createHmac('sha256', 'agent-secret-for-tests').update(`${header}.${payload}`).digest('base64url')
    );
    expect(accessTokenExpiresAt).to.equal(
      new Date((1_800_000_000 + AGENT_AUTH_TOKEN_TTL_SECONDS) * 1000).toISOString()
    );
  });

  it('names the Novu staff member impersonating the member who approved, and nobody otherwise', () => {
    const identity = { userId: 'user_1', organizationId: 'org_1', environmentId: 'env_dev' };
    const claimsOf = (token: string) => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());

    const impersonated = mintAgentToken({ ...identity, impersonatorId: 'user_clerk_staff' });

    expect(claimsOf(impersonated.accessToken).act).to.deep.equal({ sub: 'user_clerk_staff' });
    expect(claimsOf(mintAgentToken(identity).accessToken)).to.not.have.property('act');
  });

  it('mints nothing without a secret', () => {
    process.env.NOVU_AGENT_AUTH_SECRET = '';

    expect(() => mintAgentToken({ userId: 'u', organizationId: 'o', environmentId: 'e' })).to.throw(
      'NOVU_AGENT_AUTH_SECRET'
    );
  });

  it('is off without the secret, and off outside enterprise deployments', () => {
    expect(isAgentAuthEnabled()).to.equal(true);

    process.env.NOVU_ENTERPRISE = 'false';
    expect(isAgentAuthEnabled()).to.equal(false);

    process.env.NOVU_ENTERPRISE = 'true';
    process.env.NOVU_AGENT_AUTH_SECRET = '';
    expect(isAgentAuthEnabled()).to.equal(false);
  });

  it('is off where members do not sign in with Clerk, which the token check depends on', () => {
    process.env.EE_AUTH_PROVIDER = 'better-auth';

    expect(isAgentAuthEnabled()).to.equal(false);
  });

  it('links to the dashboard approval page with the user code', () => {
    process.env.DASHBOARD_URL = 'https://dashboard.novu.co/';

    expect(buildAgentAuthUrl('BCDF-GHJK')).to.equal('https://dashboard.novu.co/cli/agent-auth?code=BCDF-GHJK');
  });

  it('has no link where no dashboard URL is configured', () => {
    delete process.env.DASHBOARD_URL;
    delete process.env.FRONT_BASE_URL;

    expect(buildAgentAuthUrl('BCDF-GHJK')).to.equal(undefined);
  });
});
