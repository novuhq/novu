import { IntegrationRepository, SubscriberRepository } from '@novu/dal';
import { buildDashboardWebChatSubscriberId, ChannelTypeEnum, InAppProviderIdEnum, UserSessionData } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import jwt, { JwtPayload } from 'jsonwebtoken';

const integrationRepository = new IntegrationRepository();
const subscriberRepository = new SubscriberRepository();

describe('Dashboard Inbox token - /environments/me/dashboard-inbox-token (POST) #novu-v2', () => {
  let session: UserSession;
  let previousFlag: string | undefined;

  beforeEach(async () => {
    previousFlag = process.env.IS_SUBSCRIBER_TOKENS_ENABLED;
    process.env.IS_SUBSCRIBER_TOKENS_ENABLED = 'true';
    session = new UserSession();
    await session.initialize();
    await requireHmac(session);
  });

  afterEach(() => {
    if (previousFlag === undefined) {
      delete process.env.IS_SUBSCRIBER_TOKENS_ENABLED;
    } else {
      process.env.IS_SUBSCRIBER_TOKENS_ENABLED = previousFlag;
    }
  });

  function requestToken(body: Record<string, unknown> = {}) {
    return session.testAgent.post('/v1/environments/me/dashboard-inbox-token').send(body);
  }

  async function openInbox(body: Record<string, unknown> = {}) {
    const minted = await requestToken(body);
    expect(minted.status, JSON.stringify(minted.body)).to.equal(201);

    return session.testAgent.post('/v1/inbox/session').send({ subscriberToken: minted.body.data.token });
  }

  it('should sign the session user into an HMAC-protected Inbox with their dashboard profile', async () => {
    const sessionUser = jwt.decode(session.token.split(' ')[1]) as UserSessionData;

    const res = await openInbox({ timezone: 'Europe/Berlin' });

    expect(res.status, JSON.stringify(res.body)).to.equal(201);
    const claims = jwt.decode(res.body.data.token) as JwtPayload;
    expect(claims.subscriberId).to.equal(session.user._id);
    expect(claims.environmentId).to.equal(session.environment._id);

    const stored = await subscriberRepository.findOne({
      _environmentId: session.environment._id,
      subscriberId: session.user._id,
    });
    expect(stored).to.include({
      firstName: sessionUser.firstName,
      lastName: sessionUser.lastName,
      email: sessionUser.email,
      timezone: 'Europe/Berlin',
    });

    const feed = await session.testAgent
      .get('/v1/inbox/notifications')
      .set('Authorization', `Bearer ${res.body.data.token}`);
    expect(feed.status).to.equal(200);
  });

  it("should sign the session user's Web Chat tester into an HMAC-protected Inbox", async () => {
    const testerId = buildDashboardWebChatSubscriberId(session.user._id);

    const res = await openInbox({ identity: 'webChatTester' });

    expect(res.status, JSON.stringify(res.body)).to.equal(201);
    expect((jwt.decode(res.body.data.token) as JwtPayload).subscriberId).to.equal(testerId);
    const tester = await subscriberRepository.findOne({
      _environmentId: session.environment._id,
      subscriberId: testerId,
    });
    expect(tester?.email).to.equal(session.user.email);

    const feed = await session.testAgent
      .get('/v1/inbox/notifications')
      .set('Authorization', `Bearer ${res.body.data.token}`);
    expect(feed.status).to.equal(200);
  });

  it('should reject an identity the dashboard does not sign', async () => {
    const res = await requestToken({ identity: 'someone-else' });

    expect(res.status).to.equal(400);
  });

  it('should sign the session user even when the body names another subscriber', async () => {
    const res = await openInbox({ subscriberId: 'another-subscriber' });

    expect(res.status, JSON.stringify(res.body)).to.equal(201);
    expect((jwt.decode(res.body.data.token) as JwtPayload).subscriberId).to.equal(session.user._id);
    const other = await subscriberRepository.findOne({
      _environmentId: session.environment._id,
      subscriberId: 'another-subscriber',
    });
    expect(other).to.equal(null);
  });

  it('should keep opening the Inbox after the environment API keys are regenerated', async () => {
    const before = await openInbox();
    expect(before.status, JSON.stringify(before.body)).to.equal(201);

    const regenerated = await session.testAgent.post('/v1/environments/api-keys/regenerate').send({});
    expect(regenerated.status).to.equal(201);
    expect(regenerated.body.data[0].key).to.not.equal(session.apiKey);

    const after = await openInbox();

    expect(after.status, JSON.stringify(after.body)).to.equal(201);
    expect((jwt.decode(after.body.data.token) as JwtPayload).subscriberId).to.equal(session.user._id);
  });

  it('should sign the subscriber of the environment the dashboard has selected', async () => {
    await session.switchToProdEnvironment();
    await requireHmac(session);

    const res = await openInbox();

    expect(res.status, JSON.stringify(res.body)).to.equal(201);
    expect(res.body.data.applicationIdentifier).to.equal(session.environment.identifier);
    expect((jwt.decode(res.body.data.token) as JwtPayload).environmentId).to.equal(session.environment._id);
  });

  it('should keep opening the Inbox after the environment requires subscriber tokens', async () => {
    const required = await session.testAgent
      .put(`/v1/environments/${session.environment._id}/subscriber-tokens`)
      .send({ required: true });
    expect(required.status, JSON.stringify(required.body)).to.equal(200);

    const res = await openInbox();

    expect(res.status, JSON.stringify(res.body)).to.equal(201);
    expect((jwt.decode(res.body.data.token) as JwtPayload).subscriberId).to.equal(session.user._id);
  });

  it('should open the Inbox and keep the saved timezone when the browser reports a zone the server does not know', async () => {
    const known = await openInbox({ timezone: 'Europe/Berlin' });
    expect(known.status, JSON.stringify(known.body)).to.equal(201);

    const unknown = await openInbox({ timezone: 'Etc/Unknown' });

    expect(unknown.status, JSON.stringify(unknown.body)).to.equal(201);
    const stored = await subscriberRepository.findOne({
      _environmentId: session.environment._id,
      subscriberId: session.user._id,
    });
    expect(stored?.timezone).to.equal('Europe/Berlin');
  });

  it('should return 404 when subscriber tokens are disabled', async () => {
    process.env.IS_SUBSCRIBER_TOKENS_ENABLED = 'false';

    const res = await requestToken();

    expect(res.status).to.equal(404);
  });
});

async function requireHmac(session: UserSession) {
  await integrationRepository.update(
    {
      _environmentId: session.environment._id,
      _organizationId: session.environment._organizationId,
      providerId: InAppProviderIdEnum.Novu,
      channel: ChannelTypeEnum.IN_APP,
      active: true,
    },
    { $set: { 'credentials.hmac': true, active: true } }
  );
}
