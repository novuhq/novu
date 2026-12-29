import { randomUUID } from 'node:crypto';
import { createHash, HttpRequestHeaderKeysEnum, PinoLogger } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { ApiAuthSchemeEnum, EnvironmentTypeEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import { withPastClock } from '../helpers/e2e/with-past-clock';
import { ACCESS_LOG_MESSAGE } from './access-log.middleware';

describe('Access log #novu-v2', () => {
  let session: UserSession;
  let info: sinon.SinonStub;
  let userAgent: string;

  before(async () => {
    session = new UserSession();
    await session.initialize();
  });

  beforeEach(() => {
    info = sinon.stub(PinoLogger.root, 'info');
    // Marks the calls of one test, because a line is written after its response reached the caller.
    userAgent = `access-log-e2e-${randomUUID()}`;
  });

  afterEach(() => {
    info.restore();
  });

  /** The lines of this test once `count` of them are in. */
  async function accessLines(count: number): Promise<Record<string, unknown>[]> {
    const ownLines = () =>
      info
        .getCalls()
        .filter((logCall) => logCall.args[1] === ACCESS_LOG_MESSAGE && logCall.args[0].userAgent === userAgent)
        .map((logCall) => logCall.args[0]);

    for (let attempt = 0; attempt < 400 && ownLines().length < count; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }

    return ownLines();
  }

  it('records a dashboard read with the organization, environment and user', async () => {
    const response = await session.testAgent
      .get('/v1/environments')
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    const lines = await accessLines(1);

    expect(response.statusCode).to.equal(200);
    expect(lines).to.have.length(1);
    expect(lines[0]).to.include({
      method: 'GET',
      route: '/v1/environments',
      statusCode: 200,
      authScheme: ApiAuthSchemeEnum.BEARER,
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      userId: session.user._id,
    });
    expect(JSON.stringify(lines[0])).not.to.include(session.token.split(' ')[1]);
  });

  it('records which secret key made a call', async () => {
    const response = await session.testAgent
      .get('/v1/integrations')
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, `${ApiAuthSchemeEnum.API_KEY} ${session.apiKey}`)
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    const [line] = await accessLines(1);

    expect(response.statusCode).to.equal(200);
    expect(line).to.include({
      route: '/v1/integrations',
      authScheme: ApiAuthSchemeEnum.API_KEY,
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      apiKeyLast4: session.apiKey.slice(-4),
    });
    expect(JSON.stringify(line)).not.to.include(session.apiKey);
  });

  it('records a call without credentials', async () => {
    const response = await session.testAgent
      .get('/v1/environments')
      .unset(HttpRequestHeaderKeysEnum.AUTHORIZATION)
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    const [line] = await accessLines(1);

    expect(response.statusCode).to.equal(401);
    expect(line).to.include({ route: '/v1/environments', statusCode: 401, authScheme: 'None' });
    expect(line.organizationId).to.equal(undefined);
  });

  it('never records a secret key sent without the ApiKey prefix', async () => {
    const response = await session.testAgent
      .get('/v1/environments')
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, session.apiKey)
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    const [line] = await accessLines(1);

    expect(response.statusCode).to.equal(401);
    expect(line).to.include({ statusCode: 401, authScheme: 'unknown' });
    expect(JSON.stringify(line)).not.to.include(session.apiKey);
  });

  it('records the path that was called, with the CLI device code left out', async () => {
    const created = await session.testAgent
      .post('/v1/cli/device-sessions')
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, '')
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent)
      .send({ name: 'access-log-e2e' });
    const { deviceCode } = created.body.data;
    const pollResponse = await session.testAgent
      .post(`/v1/cli/device-sessions/${deviceCode}/poll`)
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, '')
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    // No controller answers a GET on the poll route, so there is no route to mask the code by.
    const getResponse = await session.testAgent
      .get(`/v1/cli/device-sessions/${deviceCode}/poll`)
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, '')
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    const lines = await accessLines(3);

    expect(pollResponse.statusCode).to.equal(200);
    expect(getResponse.statusCode).to.equal(404);
    expect(lines[1]).to.include({
      route: '/v1/cli/device-sessions/:deviceCode/poll',
      path: '/v1/cli/device-sessions/:deviceCode/poll',
    });
    expect(lines[2]).to.include({ path: '/v1/cli/device-sessions/:secret/poll', statusCode: 404 });
    expect(JSON.stringify(lines)).not.to.include(deviceCode);
  });

  it('records the path a request no controller answered was sent to, and its query with the values filtered', async () => {
    const response = await session.testAgent
      .get('/wp-admin/v1/setup-config.php?step=1')
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    const [line] = await accessLines(1);

    expect(response.statusCode).to.equal(404);
    expect(line).to.include({ path: '/wp-admin/v1/setup-config.php', query: '[filtered]=[filtered]', statusCode: 404 });
  });

  it('records the query string with the subscriber profile filtered', async () => {
    const response = await session.testAgent
      .get('/v2/subscribers?email=jane@acme.com&limit=10')
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, `${ApiAuthSchemeEnum.API_KEY} ${session.apiKey}`)
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);
    const [line] = await accessLines(1);

    expect(response.statusCode).to.equal(200);
    expect(line).to.include({
      route: '/v2/subscribers',
      path: '/v2/subscribers',
      query: 'email=[filtered]&limit=10',
    });
    expect(JSON.stringify(line)).not.to.include('jane');
  });

  it("records a trigger call, the worker's bridge call and an Inbox call", async () => {
    await session.testAgent
      .post('/v1/events/trigger')
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, `${ApiAuthSchemeEnum.API_KEY} ${session.apiKey}`)
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent)
      .send({ name: 'workflow-that-does-not-exist', to: 'subscriber-1', payload: {} });
    await session.testAgent
      .post(`/v1/environments/${session.environment._id}/bridge?action=execute`)
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent)
      .send({});
    const inboxResponse = await session.testAgent
      .get('/v1/inbox/notifications')
      .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, `${ApiAuthSchemeEnum.BEARER} ${session.subscriberToken}`)
      .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);

    const lines = await accessLines(3);

    expect(inboxResponse.statusCode).to.equal(200);
    expect(lines.map((line) => line.route)).to.deep.equal([
      '/v1/events/trigger',
      '/v1/environments/:environmentId/bridge',
      '/v1/inbox/notifications',
    ]);
    expect(lines[2]).to.include({
      statusCode: 200,
      authScheme: ApiAuthSchemeEnum.BEARER,
      organizationId: session.organization._id,
      environmentId: session.environment._id,
    });
    expect(lines[2].userId).to.equal(undefined);
    expect(JSON.stringify(lines[2])).not.to.include(session.subscriberId);
  });

  describe('an Inbox sign-in', () => {
    const SDK_HEADER = '@novu/react@3.22.0';
    const environmentRepository = new EnvironmentRepository();
    let previousFlag: string | undefined;
    let previousType: EnvironmentTypeEnum | undefined;

    before(async () => {
      previousFlag = process.env.IS_SUBSCRIBER_TOKENS_ENABLED;
      previousType = session.environment.type;
      process.env.IS_SUBSCRIBER_TOKENS_ENABLED = 'true';
      await setEnvironmentType(EnvironmentTypeEnum.PROD);
    });

    after(async () => {
      if (previousFlag === undefined) {
        delete process.env.IS_SUBSCRIBER_TOKENS_ENABLED;
      } else {
        process.env.IS_SUBSCRIBER_TOKENS_ENABLED = previousFlag;
      }
      await setEnvironmentType(previousType);
    });

    async function setEnvironmentType(type: EnvironmentTypeEnum | undefined) {
      await environmentRepository.update(
        { _id: session.environment._id, _organizationId: session.organization._id },
        type ? { $set: { type } } : { $unset: { type: 1 } }
      );
    }

    /** `sdkHeader: null` sends no `novu-client-version` header at all, as an SDK that doesn't say its version. */
    function signIn(body: Record<string, unknown>, { sdkHeader = SDK_HEADER }: { sdkHeader?: string | null } = {}) {
      const request = session.testAgent
        .post('/v1/inbox/session')
        .unset(HttpRequestHeaderKeysEnum.AUTHORIZATION)
        .set(HttpRequestHeaderKeysEnum.USER_AGENT, userAgent);

      return (sdkHeader === null ? request : request.set('novu-client-version', sdkHeader)).send(body);
    }

    async function mintLoginToken(subscriberId: string, expiresIn?: number): Promise<string> {
      const response = await session.testAgent
        .post(`/v2/subscribers/${subscriberId}/tokens`)
        .set(HttpRequestHeaderKeysEnum.AUTHORIZATION, `${ApiAuthSchemeEnum.API_KEY} ${session.apiKey}`)
        .send({ subscriber: { firstName: 'Ada', email: 'ada@example.com' }, expiresIn });
      expect(response.statusCode, JSON.stringify(response.body)).to.equal(201);

      return response.body.data.token;
    }

    /** The environment every line of this suite names, success or refusal. */
    const inEnvironment = () => ({
      route: '/v1/inbox/session',
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      environmentType: EnvironmentTypeEnum.PROD,
    });

    function hashOf(subscriberId: string): string {
      const hash = createHash(session.apiKey, subscriberId);
      expect(hash, 'the suite has a secret key to sign with').to.be.a('string');

      return hash as string;
    }

    function expectNothingSecret(line: Record<string, unknown>, secrets: string[]) {
      const logged = JSON.stringify(line);
      for (const secret of secrets) {
        expect(logged).not.to.include(secret);
      }
    }

    it('records a sign-in with a subscriber token, and never the token or the profile', async () => {
      const subscriberId = `access-log-token-${randomUUID()}`;
      const subscriberToken = await mintLoginToken(subscriberId);

      const response = await signIn({ applicationIdentifier: session.environment.identifier, subscriberToken });
      const [line] = await accessLines(1);

      expect(response.statusCode, JSON.stringify(response.body)).to.equal(201);
      expect(line).to.include({ ...inEnvironment(), statusCode: 201, sdk: SDK_HEADER, subscriberAuthMethod: 'token' });
      expect(line.subscriberTokenError).to.equal(undefined);
      expectNothingSecret(line, [subscriberToken, response.body.data.token, subscriberId, 'ada@example.com']);
    });

    it('records a sign-in with a subscriber hash, and never the hash', async () => {
      const subscriberId = `access-log-hash-${randomUUID()}`;
      const subscriberHash = hashOf(subscriberId);

      const response = await signIn({
        applicationIdentifier: session.environment.identifier,
        subscriberId,
        subscriberHash,
      });
      const [line] = await accessLines(1);

      expect(response.statusCode, JSON.stringify(response.body)).to.equal(201);
      expect(line).to.include({ ...inEnvironment(), statusCode: 201, sdk: SDK_HEADER, subscriberAuthMethod: 'hmac' });
      expectNothingSecret(line, [subscriberHash, subscriberId]);
    });

    it('records a sign-in without proof, from an SDK that sent no version', async () => {
      const subscriberId = `access-log-none-${randomUUID()}`;

      const response = await signIn(
        { applicationIdentifier: session.environment.identifier, subscriberId },
        { sdkHeader: null }
      );
      const [line] = await accessLines(1);

      expect(response.statusCode, JSON.stringify(response.body)).to.equal(201);
      expect(line).to.include({ ...inEnvironment(), statusCode: 201, sdk: 'unknown', subscriberAuthMethod: 'none' });
      expectNothingSecret(line, [subscriberId]);
    });

    it('records a token that is not a token, without an environment to name', async () => {
      const response = await signIn({
        applicationIdentifier: session.environment.identifier,
        subscriberToken: 'not-a-token',
      });
      const [line] = await accessLines(1);

      expect(response.statusCode).to.equal(401);
      expect(line).to.include({
        route: '/v1/inbox/session',
        statusCode: 401,
        sdk: SDK_HEADER,
        subscriberAuthMethod: 'token',
        subscriberTokenError: 'subscriber_token_invalid',
      });
      expect(line.environmentId).to.equal(undefined);
      expectNothingSecret(line, ['not-a-token']);
    });

    it('records an expired subscriber token with the environment it was made for', async () => {
      const subscriberId = `access-log-expired-${randomUUID()}`;
      const subscriberToken = await withPastClock(60_000, () => mintLoginToken(subscriberId, 1));

      const response = await signIn({ applicationIdentifier: session.environment.identifier, subscriberToken });
      const [line] = await accessLines(1);

      expect(response.statusCode, JSON.stringify(response.body)).to.equal(401);
      expect(line).to.include({
        ...inEnvironment(),
        statusCode: 401,
        subscriberAuthMethod: 'token',
        subscriberTokenError: 'subscriber_token_expired',
      });
      expectNothingSecret(line, [subscriberToken, subscriberId, 'ada@example.com']);
    });

    it('records a hash sign-in refused because the environment requires tokens, with the environment', async () => {
      await session.testAgent
        .put(`/v1/environments/${session.environment._id}/subscriber-tokens`)
        .send({ required: true })
        .expect(200);

      try {
        const subscriberId = `access-log-required-${randomUUID()}`;
        const subscriberHash = hashOf(subscriberId);
        const response = await signIn({
          applicationIdentifier: session.environment.identifier,
          subscriberId,
          subscriberHash,
        });
        const [line] = await accessLines(1);

        expect(response.statusCode).to.equal(403);
        expect(line).to.include({
          ...inEnvironment(),
          statusCode: 403,
          sdk: SDK_HEADER,
          subscriberAuthMethod: 'hmac',
          subscriberTokenError: 'subscriber_token_required',
        });
        expectNothingSecret(line, [subscriberHash, subscriberId]);
      } finally {
        await session.testAgent
          .put(`/v1/environments/${session.environment._id}/subscriber-tokens`)
          .send({ required: false })
          .expect(200);
      }
    });
  });
});
