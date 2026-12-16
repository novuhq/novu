import { HttpRequestHeaderKeysEnum } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import {
  AGENT_AUTH_AUDIENCE,
  AGENT_AUTH_TOKEN_TTL_SECONDS,
  ALL_PERMISSIONS,
  ApiAuthSchemeEnum,
  CLI_DEVICE_SESSION_NAME_AGENT_SETUP,
  CLI_DEVICE_SESSION_NAME_HUMAN_CLI,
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
  DASHBOARD_URL: 'https://dashboard.novu.test',
};
const nowSeconds = () => Math.floor(Date.now() / 1000);

describe('Agent sign-in and the Agent auth scheme #novu-v2', () => {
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

  async function startAgentSession(name = CLI_DEVICE_SESSION_NAME_AGENT_SETUP) {
    const response = await session.testAgent.post('/v1/cli/device-sessions').send({ name, machineName: 'ada-laptop' });

    return response;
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

  it('signs an agent in with one approval, and hands its CLI a token instead of an API key', async () => {
    const created = await startAgentSession();
    expect(created.statusCode).to.equal(201);
    const { deviceCode, userCode, verificationUrl } = created.body.data;
    expect(verificationUrl).to.equal(`https://dashboard.novu.test/cli/agent-auth?code=${userCode}`);
    expect(verificationUrl).to.not.include(deviceCode);

    const pending = await session.testAgent.get(`/v1/cli/agent-sessions/${userCode}`);
    expect(pending.statusCode).to.equal(200);
    expect(pending.body.data).to.deep.equal({ machineName: 'ada-laptop' });

    const approved = await session.testAgent.post(`/v1/cli/agent-sessions/${userCode}/approve`);
    expect(approved.statusCode).to.equal(200);

    const polled = await session.testAgent.post(`/v1/cli/device-sessions/${deviceCode}/poll`);
    expect(polled.body.data).to.include({ status: 'approved', organizationId: session.organization._id });
    expect(polled.body.data).to.not.have.property('apiKey');

    const development = await environmentRepository.findOne({
      _organizationId: session.organization._id,
      name: 'Development',
    });
    expect(polled.body.data.environmentId).to.equal(development?._id);

    const { accessToken } = polled.body.data;
    const workflows = await withAgentToken(session.testAgent.get('/v2/workflows'), accessToken);
    expect(workflows.statusCode).to.equal(200);

    // The token is collected once: a second poll finds nothing.
    const polledAgain = await session.testAgent.post(`/v1/cli/device-sessions/${deviceCode}/poll`);
    expect(polledAgain.body.data).to.deep.equal({ status: 'expired' });
  });

  it('does not approve a code another CLI is waiting on', async () => {
    const pending = await session.testAgent.get('/v1/cli/agent-sessions/BCDF-GHJK');
    expect(pending.statusCode).to.equal(404);

    const approved = await session.testAgent.post('/v1/cli/agent-sessions/BCDF-GHJK/approve');
    expect(approved.statusCode).to.equal(404);
  });

  it('refuses to approve without a dashboard session', async () => {
    const created = await startAgentSession();

    const approved = await session.testAgent
      .post(`/v1/cli/agent-sessions/${created.body.data.userCode}/approve`)
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, '');

    expect(approved.statusCode).to.equal(401);
  });

  it('answers not found for an organization without the agent setup flag', async () => {
    const created = await startAgentSession();
    process.env.IS_AGENT_SETUP_ONBOARDING_ENABLED = 'false';

    try {
      const approved = await session.testAgent.post(`/v1/cli/agent-sessions/${created.body.data.userCode}/approve`);
      expect(approved.statusCode).to.equal(404);
    } finally {
      process.env.IS_AGENT_SETUP_ONBOARDING_ENABLED = 'true';
    }
  });

  it('starts no agent session on a deployment without the secret', async () => {
    process.env.NOVU_AGENT_AUTH_SECRET = '';

    try {
      expect((await startAgentSession()).statusCode).to.equal(404);
      // Other CLIs are not affected.
      expect((await startAgentSession('novu-wizard')).statusCode).to.equal(201);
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

  it('keeps a human login code out of the agent approval', async () => {
    const previousHumanDashboardUrl = process.env.HUMAN_DASHBOARD_URL;
    process.env.HUMAN_DASHBOARD_URL = 'https://gethuman.test';

    try {
      const created = await startAgentSession(CLI_DEVICE_SESSION_NAME_HUMAN_CLI);
      const { userCode } = created.body.data;
      expect(userCode).to.be.a('string');

      const approved = await session.testAgent.post(`/v1/cli/agent-sessions/${userCode}/approve`);

      expect(approved.statusCode).to.equal(404);
    } finally {
      if (previousHumanDashboardUrl === undefined) {
        delete process.env.HUMAN_DASHBOARD_URL;
      } else {
        process.env.HUMAN_DASHBOARD_URL = previousHumanDashboardUrl;
      }
    }
  });
});
