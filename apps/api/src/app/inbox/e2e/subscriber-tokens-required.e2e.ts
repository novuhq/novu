import { createContextHash, createHash, encryptCredentials } from '@novu/application-generic';
import { ContextRepository, EnvironmentRepository, IntegrationRepository, SubscriberRepository } from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, ContextPayload } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import jwt, { JwtPayload } from 'jsonwebtoken';

const integrationRepository = new IntegrationRepository();
const subscriberRepository = new SubscriberRepository();
const contextRepository = new ContextRepository();
const environmentRepository = new EnvironmentRepository();

const TOKEN_REQUIRED = { error: 'subscriber_token_required' };
const PLANTED_CONTEXT: ContextPayload = { tenant: { id: 'acme', data: { plan: 'pro' } } };

describe('Require signed subscriber tokens: browser sessions #novu-v2', () => {
  let session: UserSession;
  let slackIdentifier: string;
  const previousEnv: Record<string, string | undefined> = {};

  function setEnv(key: string, value: string) {
    if (!(key in previousEnv)) {
      previousEnv[key] = process.env[key];
    }
    process.env[key] = value;
  }

  beforeEach(async () => {
    setEnv('IS_SUBSCRIBER_TOKENS_ENABLED', 'true');
    setEnv('IS_AGENT_WEB_CHAT_ENABLED', 'true');
    setEnv('IS_CONVERSATIONAL_AGENTS_ENABLED', 'true');
    session = new UserSession();
    await session.initialize();

    slackIdentifier = `slack-required-${Date.now()}`;
    await integrationRepository.create({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      credentials: encryptCredentials({ clientId: 'slack-client-id', secretKey: 'slack-client-secret', hmac: true }),
      active: true,
      identifier: slackIdentifier,
    });
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
      delete previousEnv[key];
    }
  });

  const secretKey = () => session.environment.apiKeys[0].key;

  async function requireTokens(required: boolean) {
    await session.testAgent
      .put(`/v1/environments/${session.environment._id}/subscriber-tokens`)
      .send({ required })
      .expect(200);
  }

  function hashSessionRequest(subscriberId: string, extra: Record<string, unknown> = {}) {
    return session.testAgent.post('/v1/inbox/session').send({
      applicationIdentifier: session.environment.identifier,
      subscriberId,
      subscriberHash: createHash(secretKey(), subscriberId),
      ...extra,
    });
  }

  async function hashSession(subscriberId: string) {
    const res = await hashSessionRequest(subscriberId);
    expect(res.status, JSON.stringify(res.body)).to.equal(201);

    return res.body.data.token as string;
  }

  async function legacySession(subscriberId: string) {
    const res = await legacyInit(subscriberId);
    expect(res.status, JSON.stringify(res.body)).to.equal(201);

    return res.body.data.token as string;
  }

  function legacyInit(subscriberId: string) {
    return session.testAgent.post('/v1/widgets/session/initialize').send({
      applicationIdentifier: session.environment.identifier,
      subscriberId,
      hmacHash: createHash(secretKey(), subscriberId),
      firstName: 'Legacy',
    });
  }

  async function tokenSession(subscriberId: string, body: Record<string, unknown> = {}) {
    const minted = await session.testAgent
      .post(`/v2/subscribers/${subscriberId}/tokens`)
      .set('Authorization', `ApiKey ${session.apiKey}`)
      .send(body);
    expect(minted.status, JSON.stringify(minted.body)).to.equal(201);

    const res = await session.testAgent.post('/v1/inbox/session').send({ subscriberToken: minted.body.data.token });
    expect(res.status, JSON.stringify(res.body)).to.equal(201);
    expect((jwt.decode(res.body.data.token) as JwtPayload).authMethod).to.equal('token');

    return res.body.data.token as string;
  }

  async function mintTopicGrant(subscriberId: string, topic: string) {
    const res = await session.testAgent
      .post(`/v2/subscribers/${subscriberId}/tokens`)
      .set('Authorization', `ApiKey ${session.apiKey}`)
      .send({ topic });
    expect(res.status, JSON.stringify(res.body)).to.equal(201);

    return res.body.data.token as string;
  }

  function storedSubscriber(subscriberId: string) {
    return subscriberRepository.findOne({ _environmentId: session.environment._id, subscriberId });
  }

  function storedContexts() {
    return contextRepository.find({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
    });
  }

  const bearerRoutes = {
    inboxFeed: (token: string) =>
      session.testAgent.get('/v1/inbox/notifications').set('Authorization', `Bearer ${token}`),
    legacyFeed: (token: string) =>
      session.testAgent.get('/v1/widgets/notifications/feed').set('Authorization', `Bearer ${token}`),
    webChat: (token: string) =>
      session.testAgent
        .post('/v1/web-chat/conversations')
        .set('Authorization', `Bearer ${token}`)
        .send({ agentId: 'no-such-agent', text: 'Hello' }),
    connect: (token: string) =>
      session.testAgent
        .post('/v1/inbox/channel-connections/oauth')
        .set('Authorization', `Bearer ${token}`)
        .send({ integrationIdentifier: slackIdentifier, context: { tenant: 'someone-else' } }),
  };

  describe('when the environment requires subscriber tokens', () => {
    it('should refuse every Inbox session without a token and write no subscriber or context', async () => {
      await requireTokens(true);
      const contextsBefore = await storedContexts();

      const noHash = await session.testAgent.post('/v1/inbox/session').send({
        applicationIdentifier: session.environment.identifier,
        subscriberId: 'sub-no-hash',
        context: PLANTED_CONTEXT,
      });
      const validHash = await hashSessionRequest('sub-valid-hash', {
        subscriber: { subscriberId: 'sub-valid-hash', data: { plan: 'pro' } },
      });
      const validHashAndContext = await hashSessionRequest('sub-valid-context', {
        context: PLANTED_CONTEXT,
        contextHash: createContextHash(secretKey(), PLANTED_CONTEXT),
      });

      for (const res of [noHash, validHash, validHashAndContext]) {
        expect(res.status, JSON.stringify(res.body)).to.equal(403);
        expect(res.body).to.include(TOKEN_REQUIRED);
      }
      expect(noHash.body.message).to.include('tokenEndpoint').and.to.include('https://docs.novu.co/');
      expect(await storedSubscriber('sub-no-hash')).to.equal(null);
      expect(await storedSubscriber('sub-valid-hash')).to.equal(null);
      expect(await storedSubscriber('sub-valid-context')).to.equal(null);
      expect(await storedContexts()).to.have.length(contextsBefore.length);
    });

    it('should say in the Inbox session refusal whether the environment is in development mode', async () => {
      const refusals = async () => {
        await requireTokens(true);
        const noProof = await session.testAgent.post('/v1/inbox/session').send({
          applicationIdentifier: session.environment.identifier,
          subscriberId: 'sub-mode-no-proof',
        });
        const withHash = await hashSessionRequest('sub-mode-hash');

        return [noProof, withHash].map((res) => {
          expect(res.status, JSON.stringify(res.body)).to.equal(403);
          expect(res.body).to.include(TOKEN_REQUIRED);

          return res.body.isDevelopmentMode;
        });
      };

      expect(await refusals()).to.deep.equal([true, true]);

      await session.switchToProdEnvironment();

      expect(await refusals()).to.deep.equal([false, false]);
      const legacy = await legacyInit('sub-mode-legacy');
      expect(legacy.status, JSON.stringify(legacy.body)).to.equal(403);
      expect(legacy.body).to.not.have.property('isDevelopmentMode');
    });

    it('should refuse a legacy widget session and create no subscriber', async () => {
      await requireTokens(true);

      const res = await legacyInit('sub-legacy');

      expect(res.status, JSON.stringify(res.body)).to.equal(403);
      expect(res.body).to.include(TOKEN_REQUIRED);
      expect(await storedSubscriber('sub-legacy')).to.equal(null);
    });

    it('should refuse the legacy chat OAuth start and unsigned callback and create no subscriber', async () => {
      await requireTokens(true);
      const query = { environmentId: session.environment._id, integrationIdentifier: slackIdentifier };

      const start = await session.testAgent
        .get('/v1/subscribers/sub-chat-oauth/credentials/slack/oauth')
        .query({ ...query, hmacHash: createHash(secretKey(), 'sub-chat-oauth') });
      const callback = await session.testAgent
        .get('/v1/subscribers/sub-chat-oauth/credentials/slack/oauth/callback')
        .query({ ...query, code: 'slack-code' });

      for (const res of [start, callback]) {
        expect(res.status, JSON.stringify(res.body)).to.equal(403);
        expect(res.body).to.include(TOKEN_REQUIRED);
      }
      expect(await storedSubscriber('sub-chat-oauth')).to.equal(null);
    });

    it('should refuse hash bearers minted before it was required on Inbox, legacy, Web Chat and connect routes', async () => {
      const inboxBearer = await hashSession('sub-old');
      const legacyBearer = await legacySession('sub-old-legacy');
      expect((await bearerRoutes.inboxFeed(inboxBearer)).status).to.equal(200);
      expect((await bearerRoutes.legacyFeed(legacyBearer)).status).to.equal(200);

      await requireTokens(true);

      for (const [name, call] of Object.entries(bearerRoutes)) {
        const bearer = name === 'legacyFeed' ? legacyBearer : inboxBearer;
        const res = await call(bearer);
        expect(res.status, `${name}: ${JSON.stringify(res.body)}`).to.equal(401);
        expect(res.body, name).to.include(TOKEN_REQUIRED);
      }
    });

    it('should refuse an HS256 session that claims to be a token session on Inbox, legacy, Web Chat and connect routes', async () => {
      const forged = jwt.sign(
        { ...(jwt.decode(await hashSession('sub-forged')) as JwtPayload), authMethod: 'token', scope: [] },
        `${process.env.JWT_SECRET}`,
        { algorithm: 'HS256' }
      );
      await requireTokens(true);

      for (const [name, call] of Object.entries(bearerRoutes)) {
        const res = await call(forged);
        expect(res.status, `${name}: ${JSON.stringify(res.body)}`).to.equal(401);
        expect(res.body, name).to.not.include(TOKEN_REQUIRED);
      }
    });

    it('should keep serving a token session on the Inbox, Web Chat and connect routes', async () => {
      await requireTokens(true);
      const token = await tokenSession('sub-token', { context: { tenant: 'acme' } });

      expect((await bearerRoutes.inboxFeed(token)).status).to.equal(200);
      const webChat = await bearerRoutes.webChat(token);
      expect(webChat.status, JSON.stringify(webChat.body)).to.equal(400);
      expect(webChat.body.message).to.equal('This agent is not available on web chat');
      const connect = await session.testAgent
        .post('/v1/inbox/channel-connections/oauth')
        .set('Authorization', `Bearer ${token}`)
        .send({ integrationIdentifier: slackIdentifier });
      expect(connect.status, JSON.stringify(connect.body)).to.equal(201);
    });

    it('should need a topic grant to subscribe', async () => {
      await requireTokens(true);
      const token = await tokenSession('sub-topic');
      const subscribe = (body: Record<string, unknown>) =>
        session.testAgent
          .post('/v1/inbox/topics/ticket:1/subscriptions')
          .set('Authorization', `Bearer ${token}`)
          .send(body);

      const withoutGrant = await subscribe({ identifier: 'without' });
      const withGrant = await subscribe({
        identifier: 'with',
        topicGrant: await mintTopicGrant('sub-topic', 'ticket:1'),
      });

      expect(withoutGrant.status, JSON.stringify(withoutGrant.body)).to.equal(403);
      expect(withoutGrant.body).to.include({ error: 'topic_grant_required' });
      expect(withGrant.status, JSON.stringify(withGrant.body)).to.equal(201);
    });

    it('should accept hash sessions again once it is turned off', async () => {
      await requireTokens(true);
      expect((await hashSessionRequest('sub-again')).status).to.equal(403);

      await requireTokens(false);

      const token = await hashSession('sub-again');
      expect((await bearerRoutes.inboxFeed(token)).status).to.equal(200);
      expect((await legacyInit('sub-again-legacy')).status).to.equal(201);
    });
  });

  it('should change nothing while the flag is off, even with the setting stored', async () => {
    await environmentRepository.update(
      { _id: session.environment._id, _organizationId: session.organization._id },
      { $set: { 'subscriberTokens.requiredAt': new Date() } }
    );
    setEnv('IS_SUBSCRIBER_TOKENS_ENABLED', 'false');

    const token = await hashSession('sub-flag-off');
    const legacy = await legacySession('sub-flag-off-legacy');

    expect((await bearerRoutes.inboxFeed(token)).status).to.equal(200);
    expect((await bearerRoutes.legacyFeed(legacy)).status).to.equal(200);
  });
});
