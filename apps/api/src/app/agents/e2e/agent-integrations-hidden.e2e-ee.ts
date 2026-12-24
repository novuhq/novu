import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { encryptCredentials } from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  ChannelConnectionRepository,
  IntegrationRepository,
  SubscriberRepository,
} from '@novu/dal';
import { PhotonImessageChatProvider } from '@novu/providers/dist/cjs/lib/chat/photon-imessage/photon-imessage.provider';
import { SendblueChatProvider } from '@novu/providers/dist/cjs/lib/chat/sendblue/sendblue.provider';
import { ChannelTypeEnum, ChatProviderIdEnum, HIDDEN_VALUE, type ICredentials } from '@novu/shared';
import * as safeOutboundHttp from '@novu/shared/utils/safe-outbound-http';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { restore, stub } from 'sinon';
import {
  apiKeyHeader,
  createSessionWithHide,
  setHide,
  signInAsAuthor,
  signInAsOwner,
  useDataPrivacyEnv,
} from '../../../../e2e/data-privacy-hide';

const H = HIDDEN_VALUE;
const AGENT = 'hidden-agent';
const INTEGRATION = 'hidden-integration';

const agentIntegrationRepository = new AgentIntegrationRepository();
const channelConnectionRepository = new ChannelConnectionRepository();
const integrationRepository = new IntegrationRepository();
const subscriberRepository = new SubscriberRepository();

function scopeOf(session: UserSession) {
  return { _environmentId: session.environment._id, _organizationId: session.organization._id };
}

/** An agent connected to an integration of the provider, in the session's environment. */
async function seedAgent(session: UserSession, providerId: ChatProviderIdEnum, credentials: ICredentials) {
  const scope = scopeOf(session);
  const { body: agent } = await session.testAgent
    .post('/v1/agents')
    .set('Authorization', apiKeyHeader(session))
    .send({ name: 'Hidden agent', identifier: AGENT })
    .expect(201);
  const integration = await integrationRepository.create({
    ...scope,
    providerId,
    channel: ChannelTypeEnum.CHAT,
    credentials: encryptCredentials(credentials),
    active: true,
    identifier: INTEGRATION,
  });
  await agentIntegrationRepository.create({ ...scope, _agentId: agent.data._id, _integrationId: integration._id });
}

/**
 * The proxy returns whatever Slack answers, so Hide can't mask it: a caller Hide restricts is refused before Slack is
 * called. Each test starts in Production with Hide on, as the Owner.
 */
describe('Calling Slack under Hide - /agents/:identifier/integrations/:integrationIdentifier/platform-api (POST) #novu-v2', () => {
  const REFUSED = "The platform API can't be called while Hide is on for your role. Owners and Admins can call it.";
  const HISTORY = { ok: true, messages: [{ user: 'U1', text: 'Please refund order 1234' }] };

  useDataPrivacyEnv({ IS_CONVERSATIONAL_AGENTS_ENABLED: 'true', IS_AGENT_PLATFORM_EVENTS_ENABLED: 'true' });
  let session: UserSession;
  let slack: Server;
  let slackCalls: (string | undefined)[];
  let slackApiUrl: string | undefined;

  before(async () => {
    slack = createServer((request, response) => {
      slackCalls.push(request.url);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(HISTORY));
    });
    await new Promise<void>((resolve) => slack.listen(0, '127.0.0.1', resolve));
    slackApiUrl = process.env.SLACK_API_URL;
    process.env.SLACK_API_URL = `http://127.0.0.1:${(slack.address() as AddressInfo).port}/api`;
  });

  after(async () => {
    if (slackApiUrl === undefined) {
      delete process.env.SLACK_API_URL;
    } else {
      process.env.SLACK_API_URL = slackApiUrl;
    }
    slack.closeAllConnections();
    await new Promise((resolve) => slack.close(resolve));
  });

  beforeEach(async () => {
    slackCalls = [];
    session = await createSessionWithHide();
  });

  async function seedSlackAgent() {
    await seedAgent(session, ChatProviderIdEnum.Slack, {});
    await channelConnectionRepository.create({
      ...scopeOf(session),
      identifier: 'hidden-connection',
      integrationIdentifier: INTEGRATION,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      contextKeys: [],
      workspace: { id: 'T1', name: 'Acme' },
      auth: { accessToken: 'xoxb-hidden' },
    });
  }

  function readHistory(authorization?: string) {
    const request = session.testAgent
      .post(`/v1/agents/${AGENT}/integrations/${INTEGRATION}/platform-api`)
      .send({ method: 'POST', path: '/conversations.history', body: { channel: 'C1' } });

    return authorization ? request.set('Authorization', authorization) : request;
  }

  it('refuses an Author in Production without calling Slack', async () => {
    await seedSlackAgent();
    await signInAsAuthor(session);

    const { body } = await readHistory().expect(403);

    expect(body.message).to.equal(REFUSED);
    expect(slackCalls).to.deep.equal([]);
  });

  it('refuses an Author whichever Hide option is on', async () => {
    await seedSlackAgent();
    await setHide(session, { messageContent: false, subscriber: false });
    await signInAsAuthor(session);

    const { body } = await readHistory().expect(403);

    expect(body.message).to.equal(REFUSED);
    expect(slackCalls).to.deep.equal([]);
  });

  it('returns Slack’s answer to the Owner and to an API key', async () => {
    await seedSlackAgent();

    const { body: owner } = await readHistory().expect(200);
    const { body: apiKey } = await readHistory(apiKeyHeader(session)).expect(200);

    expect(owner.data.body).to.deep.equal(HISTORY);
    expect(apiKey.data.body).to.deep.equal(HISTORY);
    expect(slackCalls).to.deep.equal(['/api/conversations.history', '/api/conversations.history']);
  });

  it('returns Slack’s answer to an Author in Development', async () => {
    await session.switchToDevEnvironment();
    await seedSlackAgent();
    await signInAsAuthor(session);

    const { body } = await readHistory().expect(200);

    expect(body.data.body).to.deep.equal(HISTORY);
  });
});

/**
 * The test sends to a subscriber's stored number, which comes back in the error text and inside Meta's message ID.
 * Each test starts in Production with Hide on, as the Owner. Meta's API is stubbed.
 */
describe('Sending a WhatsApp test under Hide - /agents/:identifier/integrations/:integrationIdentifier/whatsapp/test-template (POST) #novu-v2', () => {
  const PHONE = '+14155551234';
  const MESSAGE_ID = `wamid.${Buffer.from('14155551234').toString('base64')}`;
  const SENT = { statusCode: 200, body: { messages: [{ id: MESSAGE_ID }] } };
  const NOT_ALLOWED = { statusCode: 400, body: { error: { code: 131030, message: 'Recipient not in allowed list' } } };

  useDataPrivacyEnv({ IS_CONVERSATIONAL_AGENTS_ENABLED: 'true' });
  let session: UserSession;
  let metaAnswer: typeof SENT | typeof NOT_ALLOWED;

  beforeEach(async () => {
    session = await createSessionWithHide();
    await seedAgent(session, ChatProviderIdEnum.WhatsAppBusiness, {
      apiToken: 'token',
      phoneNumberIdentification: 'phone-number-id',
    });
    for (const subscriberId of ['maya', session.user._id]) {
      await subscriberRepository.create({ ...scopeOf(session), subscriberId, phone: PHONE });
    }
    stub(safeOutboundHttp, 'safeOutboundJsonRequest').callsFake((async ({ url }: { url: URL }) =>
      url.pathname.endsWith('/messages') ? metaAnswer : { statusCode: 200, body: { data: { app_id: '1' } } }) as never);
  });

  afterEach(() => {
    restore();
  });

  async function sendTest(subscriberId: string, answer: typeof metaAnswer) {
    metaAnswer = answer;
    const { body } = await session.testAgent
      .post(`/v1/agents/${AGENT}/integrations/${INTEGRATION}/whatsapp/test-template`)
      .send({ subscriberId })
      .expect(200);

    return body.data;
  }

  it('hides a customer’s number from an Author, in the error and in the message ID', async () => {
    await signInAsAuthor(session);

    const refused = await sendTest('maya', NOT_ALLOWED);
    const sent = await sendTest('maya', SENT);

    expect(refused.error.code).to.equal('recipient_not_allowed');
    expect(refused.error.message).to.match(new RegExp(`^${H} isn't on your test recipient list`));
    expect(refused.error.helpUrl).to.be.a('string').and.not.equal(H);
    expect(sent).to.deep.include({ success: true, messageId: H });
  });

  it('shows an Author their own number when they test with their own subscriber', async () => {
    await signInAsAuthor(session);

    const refused = await sendTest(session.user._id, NOT_ALLOWED);
    const sent = await sendTest(session.user._id, SENT);

    expect(refused.error.message).to.include(PHONE);
    expect(sent.messageId).to.equal(MESSAGE_ID);
  });

  it('shows the Owner a customer’s number', async () => {
    await signInAsOwner(session);

    const refused = await sendTest('maya', NOT_ALLOWED);
    const sent = await sendTest('maya', SENT);

    expect(refused.error.message).to.include(PHONE);
    expect(sent.messageId).to.equal(MESSAGE_ID);
  });
});

/**
 * Photon and Sendblue refuse in their own words, which can quote the recipient's stored number. Each test starts in
 * Production with Hide on, as the Owner. The provider is stubbed.
 */
describe('Sending an iMessage test under Hide - /agents/:identifier/integrations/:integrationIdentifier/:provider/test-message (POST) #novu-v2', () => {
  const PHONE = '+14155551234';
  const PROVIDERS = [
    {
      path: 'photon',
      providerId: ChatProviderIdEnum.PhotonImessage,
      provider: PhotonImessageChatProvider,
      refusal: `${PHONE} must text their assigned Photon number once, or accept an invite, before this project can message them.`,
      code: 'recipient_not_opted_in',
    },
    {
      path: 'sendblue',
      providerId: ChatProviderIdEnum.Sendblue,
      provider: SendblueChatProvider,
      refusal: `${PHONE} is not a verified contact`,
      code: 'recipient_not_verified',
    },
  ];

  useDataPrivacyEnv({ IS_CONVERSATIONAL_AGENTS_ENABLED: 'true' });
  let session: UserSession;

  beforeEach(async () => {
    session = await createSessionWithHide();
    for (const subscriberId of ['maya', session.user._id]) {
      await subscriberRepository.create({ ...scopeOf(session), subscriberId, phone: PHONE });
    }
  });

  afterEach(() => {
    restore();
  });

  for (const { path, providerId, provider, refusal, code } of PROVIDERS) {
    describe(path, () => {
      beforeEach(async () => {
        await seedAgent(session, providerId, { apiKey: 'key', secretKey: 'secret', from: '+15122164639' });
        stub(provider.prototype, 'sendMessage').rejects(new Error(refusal));
      });

      async function sendTest(subscriberId: string, authorization?: string) {
        const request = session.testAgent
          .post(`/v1/agents/${AGENT}/integrations/${INTEGRATION}/${path}/test-message`)
          .send({ subscriberId });
        const { body } = await (authorization ? request.set('Authorization', authorization) : request).expect(200);

        return body.data;
      }

      it('hides a customer’s number from an Author, keeping the error code', async () => {
        await signInAsAuthor(session);

        const refused = await sendTest('maya');

        expect(refused).to.deep.include({ success: false, error: { code, message: H } });
        expect(JSON.stringify(refused)).to.not.include('4155551234');
      });

      it('shows an Author their own number when they test with their own subscriber', async () => {
        await signInAsAuthor(session);

        expect((await sendTest(session.user._id)).error.message).to.include(PHONE);
      });

      it('shows the Owner and an API key a customer’s number', async () => {
        expect((await sendTest('maya')).error.message).to.include(PHONE);
        expect((await sendTest('maya', apiKeyHeader(session))).error.message).to.include(PHONE);
      });
    });
  }
});
