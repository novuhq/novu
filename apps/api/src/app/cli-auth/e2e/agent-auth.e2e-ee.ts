import { HttpRequestHeaderKeysEnum } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import {
  AGENT_AUTH_AUDIENCE,
  AGENT_AUTH_TOKEN_TTL_SECONDS,
  ALL_PERMISSIONS,
  ApiAuthSchemeEnum,
  EnvironmentTypeEnum,
  MemberRoleEnum,
} from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import jwt from 'jsonwebtoken';
import sinon from 'sinon';

const SECRET = 'agent-auth-e2e-secret';
const ENV_OVERRIDES = {
  NOVU_AGENT_AUTH_SECRET: SECRET,
  NOVU_ENTERPRISE: 'true',
  IS_AGENT_SETUP_ONBOARDING_ENABLED: 'true',
};
const nowSeconds = () => Math.floor(Date.now() / 1000);

describe('Agent setup tokens and the Agent auth scheme #novu-v2', () => {
  const { EEOrganizationRepository } = require('@novu/ee-auth');
  const environmentRepository = new EnvironmentRepository();

  let session: UserSession;
  let membershipStub: sinon.SinonStub;
  const previousEnv: Record<string, string | undefined> = {};

  function withAgentToken(req: ReturnType<UserSession['testAgent']['get']>, token: string) {
    return req.set(HttpRequestHeaderKeysEnum.AUTHORIZATION, `${ApiAuthSchemeEnum.AGENT} ${token}`);
  }

  function mintToken(claims: Record<string, unknown> = {}, secret = SECRET) {
    return jwt.sign(
      {
        sub: session.user._id,
        organizationId: session.organization._id,
        environmentId: session.environment._id,
        aud: AGENT_AUTH_AUDIENCE,
        iat: nowSeconds(),
        exp: nowSeconds() + AGENT_AUTH_TOKEN_TTL_SECONDS,
        ...claims,
      },
      secret,
      { algorithm: 'HS256' }
    );
  }

  before(() => {
    for (const [key, value] of Object.entries(ENV_OVERRIDES)) {
      previousEnv[key] = process.env[key];
      process.env[key] = value;
    }
  });

  after(() => {
    for (const key of Object.keys(ENV_OVERRIDES)) {
      if (previousEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previousEnv[key];
      }
    }
  });

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();

    // The API resolves membership from Clerk, which the test server cannot reach.
    membershipStub = sinon
      .stub(EEOrganizationRepository.prototype, 'getUserOrganizationMembership')
      .callsFake(async (userId: string, organizationId: string) =>
        userId === session.user._id && organizationId === session.organization._id
          ? { role: MemberRoleEnum.OWNER, permissions: ALL_PERMISSIONS }
          : null
      );
  });

  afterEach(() => {
    membershipStub.restore();
  });

  it('gives a signed-in member a token that works in their Development environment', async () => {
    const created = await session.testAgent.post('/v1/cli/agent-tokens');
    expect(created.statusCode).to.equal(201);

    const development = await environmentRepository.findOne({
      _organizationId: session.organization._id,
      name: 'Development',
    });
    const { accessToken, accessTokenExpiresAt, environmentId, organizationId } = created.body.data;
    expect(environmentId).to.equal(development?._id);
    expect(organizationId).to.equal(session.organization._id);
    expect(new Date(accessTokenExpiresAt).getTime()).to.be.closeTo(
      Date.now() + AGENT_AUTH_TOKEN_TTL_SECONDS * 1000,
      60_000
    );

    const workflows = await withAgentToken(session.testAgent.get('/v2/workflows'), accessToken);
    expect(workflows.statusCode).to.equal(200);
  });

  it('gives no token without a dashboard session', async () => {
    const created = await session.testAgent
      .post('/v1/cli/agent-tokens')
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, '');

    expect(created.statusCode).to.equal(401);
  });

  it('does not let an agent token mint another', async () => {
    const created = await withAgentToken(session.testAgent.post('/v1/cli/agent-tokens'), mintToken());

    expect(created.statusCode).to.equal(401);
    expect(created.body.message).to.equal('API endpoint not accessible');
  });

  it('answers not found for an organization without the agent setup flag', async () => {
    process.env.IS_AGENT_SETUP_ONBOARDING_ENABLED = 'false';

    try {
      expect((await session.testAgent.post('/v1/cli/agent-tokens')).statusCode).to.equal(404);
    } finally {
      process.env.IS_AGENT_SETUP_ONBOARDING_ENABLED = 'true';
    }
  });

  it('answers not found on a deployment without the secret', async () => {
    process.env.NOVU_AGENT_AUTH_SECRET = '';

    try {
      expect((await session.testAgent.post('/v1/cli/agent-tokens')).statusCode).to.equal(404);
    } finally {
      process.env.NOVU_AGENT_AUTH_SECRET = SECRET;
    }
  });

  describe('what the token reaches', () => {
    it('reads the Development environment it was minted for, without its API keys', async () => {
      const response = await withAgentToken(session.testAgent.get('/v1/environments/me'), mintToken());

      expect(response.statusCode).to.equal(200);
      expect(response.body.data._id).to.equal(session.environment._id);
      expect(response.body.data).to.not.have.property('apiKeys');
    });

    for (const [method, path] of [
      ['get', '/v1/environments/api-keys'],
      ['get', '/v1/environments'],
      ['get', '/v1/integrations'],
      ['put', '/v2/workflows/some-workflow/sync'],
      ['delete', '/v2/workflows/some-workflow'],
      ['get', '/v1/organizations/me'],
    ] as const) {
      it(`is kept away from ${method.toUpperCase()} ${path}`, async () => {
        const response = await withAgentToken(session.testAgent[method](path), mintToken());

        expect(response.statusCode).to.equal(401);
        expect(response.body.message).to.equal('API endpoint not accessible');
      });
    }

    it('is refused for the Production environment', async () => {
      const production = await environmentRepository.findOne({
        _organizationId: session.organization._id,
        name: 'Production',
      });

      const response = await withAgentToken(
        session.testAgent.get('/v2/workflows'),
        mintToken({ environmentId: production?._id })
      );

      expect(response.statusCode).to.equal(401);
      expect(response.body.message).to.equal('Agent tokens only work in the Development environment');
    });

    it('is refused for a production environment that is named Development', async () => {
      await environmentRepository.update(
        { _id: session.environment._id, _organizationId: session.organization._id },
        { $set: { type: EnvironmentTypeEnum.PROD } }
      );

      const response = await withAgentToken(session.testAgent.get('/v2/workflows'), mintToken());

      expect(response.statusCode).to.equal(401);
      expect(response.body.message).to.equal('Agent tokens only work in the Development environment');
    });

    it('cannot be pointed at another environment with a query', async () => {
      const production = await environmentRepository.findOne({
        _organizationId: session.organization._id,
        name: 'Production',
      });

      const response = await withAgentToken(
        session.testAgent.get(`/v2/workflows/some-workflow?environmentId=${production?._id}`),
        mintToken()
      );

      expect(response.statusCode).to.equal(403);
    });

    it('is refused once the member left the organization', async () => {
      membershipStub.callsFake(async () => null);

      const response = await withAgentToken(session.testAgent.get('/v2/workflows'), mintToken());

      expect(response.statusCode).to.equal(401);
    });

    it('is refused when expired or signed with another secret', async () => {
      const expired = mintToken({ iat: nowSeconds() - 7200, exp: nowSeconds() - 3600 });
      const forged = mintToken({}, 'another-secret');

      expect((await withAgentToken(session.testAgent.get('/v2/workflows'), expired)).statusCode).to.equal(401);
      expect((await withAgentToken(session.testAgent.get('/v2/workflows'), forged)).statusCode).to.equal(401);
    });
  });
});
