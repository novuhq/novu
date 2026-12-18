/**
 * The Slack welcome message after an install that did not go through the Novu dashboard (NV-9680).
 *
 * Each test replays one way a customer's user ends up with the agent's Slack app in their workspace, then opens
 * the app's Messages tab (`app_home_opened`) and checks what the user gets. A missing welcome prints the stored
 * connections next to the failure.
 *
 * Slack is the in-process emulator; only `oauth.v2.access` is stubbed, the rest runs through the real routes:
 * `POST /v1/integrations/channel-connections/oauth` (what `<SlackConnectButton>` calls), the OAuth callback,
 * `POST /v1/channel-connections` and the agent webhook.
 */

import { encryptCredentials, SLACK_OAUTH_ACCESS_URL } from '@novu/application-generic';
import {
  AgentIntegrationRepository,
  AgentRepository,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  IntegrationRepository,
} from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import { UserSession } from '@novu/testing';
import axios from 'axios';
import { expect } from 'chai';
import sinon from 'sinon';
import { buildSlackAppUninstalled, signSlackRequest } from './helpers/providers/slack';
import {
  getChannelHistory,
  getEmulatorUrl,
  getRecordedCalls,
  startSlackEmulator,
  stopSlackEmulator,
} from './helpers/slack-emulator';

const SIGNING_SECRET = 'test-slack-signing-secret';
const WELCOME = 'Welcome to the support agent.';
const WORKSPACE = { id: 'T_WORKSPACE', name: 'Acme Workspace' };
const BOT_TOKEN = 'xoxb-test-bot';
/** The customer's fixed per-user connection identifier (`native-slack-<orgId>-<userId>`). */
const CONNECTION_IDENTIFIER = 'native-slack-org1-user1';
const SUBSCRIBER_ID = 'user-1';

const POLL_TIMEOUT_MS = 5_000;
const POLL_INTERVAL_MS = 100;
/** How long to wait before concluding nothing was posted. */
const QUIET_PERIOD_MS = 1_500;

const agentRepository = new AgentRepository();
const integrationRepository = new IntegrationRepository();
const agentIntegrationRepository = new AgentIntegrationRepository();
const channelConnectionRepository = new ChannelConnectionRepository();
const channelEndpointRepository = new ChannelEndpointRepository();

describe('Agent Slack welcome after an install outside the dashboard #novu-v2', () => {
  let session: UserSession;
  let agentId: string;
  /** The Slack integration linked to the agent. */
  let agentIntegration: string;
  /** A second Slack integration on the same Slack app, used for plain notifications. */
  let otherIntegration: string;
  const previousConversationalAgentsFlag = process.env.IS_CONVERSATIONAL_AGENTS_ENABLED;

  before(async () => {
    process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = 'true';
    await startSlackEmulator();
  });

  after(async () => {
    await stopSlackEmulator();
    if (previousConversationalAgentsFlag === undefined) {
      delete process.env.IS_CONVERSATIONAL_AGENTS_ENABLED;
    } else {
      process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = previousConversationalAgentsFlag;
    }
  });

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();

    const created = await session.testAgent.post('/v1/agents').send({
      name: 'Support Agent',
      identifier: `support-agent-${Date.now()}`,
    });
    expect(created.status, JSON.stringify(created.body)).to.equal(201);
    agentId = created.body.data._id;
    await agentRepository.update(
      { _id: agentId, _environmentId: session.environment._id, _organizationId: session.organization._id },
      { $set: { 'behavior.subscriberAccess': 'open', 'behavior.welcomeMessage': WELCOME } }
    );

    agentIntegration = await seedSlackIntegration(`support-agent-${Date.now()}`);
    otherIntegration = await seedSlackIntegration(`slack-${Date.now()}`);
    const integration = await integrationRepository.findOne({
      _environmentId: session.environment._id,
      identifier: agentIntegration,
    });
    await agentIntegrationRepository.create({
      _agentId: agentId,
      _integrationId: integration?._id,
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
    });

    // The token exchange is the one call that cannot reach the emulator: Slack's OAuth host is fixed.
    const post = sinon.stub(axios, 'post');
    post.callThrough();
    post.withArgs(SLACK_OAUTH_ACCESS_URL).resolves({
      data: { ok: true, access_token: BOT_TOKEN, team: WORKSPACE, bot_user_id: 'UBOT', authed_user: { id: 'U_USER' } },
    });
  });

  afterEach(() => {
    sinon.restore();
  });

  async function seedSlackIntegration(identifier: string): Promise<string> {
    const integration = await integrationRepository.create({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      credentials: encryptCredentials({
        signingSecret: SIGNING_SECRET,
        clientId: 'slack-client-id',
        secretKey: 'slack-client-secret',
      }),
      active: true,
      name: identifier,
      identifier,
      priority: 1,
      primary: false,
      deleted: false,
    });

    return integration.identifier;
  }

  /** What `<SlackConnectButton integrationIdentifier connectionIdentifier connectionMode="subscriber" autoLinkUser>` does. */
  async function installWithConnectButton(integrationIdentifier: string, { autoLinkUser = false } = {}) {
    const generated = await session.testAgent.post('/v1/integrations/channel-connections/oauth').send({
      integrationIdentifier,
      connectionIdentifier: CONNECTION_IDENTIFIER,
      subscriberId: SUBSCRIBER_ID,
      connectionMode: 'subscriber',
      autoLinkUser,
    });
    expect(generated.status, JSON.stringify(generated.body)).to.equal(201);

    const state = new URL(generated.body.data.url).searchParams.get('state');
    const callback = await session.testAgent
      .get('/v1/integrations/chat/oauth/callback')
      .query({ code: 'test-code', state });
    expect(callback.status, callback.text).to.be.oneOf([200, 302]);
  }

  /** A fresh, empty conversation standing in for the user's DM with the bot. */
  async function createEmptyDm(): Promise<string> {
    const res = await fetch(`${getEmulatorUrl()}/api/conversations.create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Bearer ${BOT_TOKEN}` },
      body: new URLSearchParams({ name: `dm-${Date.now()}-${Math.floor(Math.random() * 1e6)}` }).toString(),
    });
    const body = (await res.json()) as { ok: boolean; channel?: { id: string }; error?: string };
    if (!body.ok || !body.channel) {
      throw new Error(`Failed to create emulator conversation: ${body.error ?? JSON.stringify(body)}`);
    }

    return body.channel.id;
  }

  /** The user opens the app's Messages tab: Slack calls the agent webhook of the agent's integration. */
  async function openMessagesTab(channel: string): Promise<string> {
    const eventTs = `${Date.now() / 1000}`;
    const body = JSON.stringify({
      token: 'deprecated-token',
      team_id: WORKSPACE.id,
      api_app_id: 'A_TEST',
      event: { type: 'app_home_opened', user: 'U_USER', channel, tab: 'messages', event_ts: eventTs },
      type: 'event_callback',
      event_id: `Ev_home_${eventTs}`,
      event_time: Math.floor(Date.now() / 1000),
      authorizations: [{ enterprise_id: null, team_id: WORKSPACE.id, user_id: 'UBOT', is_bot: true }],
    });

    const res = await session.testAgent
      .post(`/v1/agents/${agentId}/webhook/${agentIntegration}`)
      .set(signSlackRequest(SIGNING_SECRET, Math.floor(Date.now() / 1000), body))
      .set('content-type', 'application/json')
      .send(body);

    return res.status === 200 ? '200' : `${res.status} "${res.body?.message ?? JSON.stringify(res.body)}"`;
  }

  /** The connections Novu holds, as the welcome lookup sees them. */
  async function describeConnections(): Promise<string> {
    const connections = await channelConnectionRepository.find({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
    });
    if (connections.length === 0) {
      return '(no channel connections)';
    }

    return connections
      .map((connection) => {
        const onAgentIntegration = connection.integrationIdentifier === agentIntegration;

        return `${connection.identifier} → integration ${onAgentIntegration ? 'AGENT' : 'OTHER'} (${connection.integrationIdentifier}), workspace ${connection.workspace?.id}`;
      })
      .join('\n  ');
  }

  async function expectWelcome(channel: string, webhookAnswer: string) {
    const deadline = Date.now() + POLL_TIMEOUT_MS;
    let texts: Array<string | undefined> = [];
    while (Date.now() < deadline && texts.length === 0) {
      texts = ((await getChannelHistory(channel)).messages ?? []).map((message) => message.text);
      if (texts.length === 0) {
        await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
      }
    }

    expect(
      texts,
      `no welcome in the DM.\n  Slack's event got: ${webhookAnswer}\n  The lookup needs a connection on the AGENT integration for workspace ${WORKSPACE.id}; Novu holds:\n  ${await describeConnections()}\n`
    ).to.deep.equal([WELCOME]);
  }

  /** Slack still gets its 200, so it neither retries nor flags the app's Request URL. */
  async function expectNothingPosted(channel: string, webhookAnswer: string) {
    expect(webhookAnswer).to.equal('200');
    await new Promise((resolve) => setTimeout(resolve, QUIET_PERIOD_MS));
    expect((await getChannelHistory(channel)).messages ?? []).to.deep.equal([]);
  }

  async function connectionIntegration(): Promise<string | undefined> {
    const connection = await channelConnectionRepository.findOne({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      identifier: CONNECTION_IDENTIFIER,
    });

    return connection?.integrationIdentifier;
  }

  it('Connect button on the agent integration: welcome arrives', async () => {
    await installWithConnectButton(agentIntegration);

    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectWelcome(dm, webhookAnswer);
  });

  it("the customer's own OAuth install, bot token registered with POST /v1/channel-connections: welcome arrives", async () => {
    const subscriber = await session.testAgent.post('/v2/subscribers').send({ subscriberId: SUBSCRIBER_ID });
    expect(subscriber.status, JSON.stringify(subscriber.body)).to.equal(201);
    const registered = await session.testAgent.post('/v1/channel-connections').send({
      identifier: CONNECTION_IDENTIFIER,
      integrationIdentifier: agentIntegration,
      subscriberId: SUBSCRIBER_ID,
      workspace: WORKSPACE,
      auth: { accessToken: BOT_TOKEN },
    });
    expect(registered.status, JSON.stringify(registered.body)).to.equal(201);

    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectWelcome(dm, webhookAnswer);
  });

  it("the customer's own OAuth install, nothing registered with Novu: Slack gets 200 and nothing is posted", async () => {
    // Novu never saw this workspace's bot token, so there is nothing to post with.
    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectNothingPosted(dm, webhookAnswer);
  });

  it('Connect button on another integration only: the connection stays there, Slack gets 200 and nothing is posted', async () => {
    await installWithConnectButton(otherIntegration);

    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectNothingPosted(dm, webhookAnswer);
    expect(await connectionIntegration()).to.equal(otherIntegration);
  });

  it('reconnecting on the agent integration with the same connection identifier moves the connection there: welcome arrives', async () => {
    await installWithConnectButton(otherIntegration);
    await installWithConnectButton(agentIntegration);

    expect(await connectionIntegration()).to.equal(agentIntegration);
    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectWelcome(dm, webhookAnswer);
  });

  it('same, while another workspace is already installed on the agent integration (an earlier install left a token on the agent integration): welcome arrives', async () => {
    // Installed earlier through the dashboard, from the customer's own workspace.
    await channelConnectionRepository.create({
      identifier: `dashboard-install-${Date.now()}`,
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      integrationIdentifier: agentIntegration,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      contextKeys: [],
      workspace: { id: 'T_OTHER', name: 'Another workspace' },
      auth: { accessToken: 'xoxb-another-workspace' },
    });
    await installWithConnectButton(otherIntegration);
    await installWithConnectButton(agentIntegration);

    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectWelcome(dm, webhookAnswer);
    const welcomeTokens = getRecordedCalls('chat.postMessage')
      .filter((call) => call.options.channel === dm)
      .map((call) => call.token);
    expect(welcomeTokens, "the welcome must use this workspace's token").to.deep.equal([BOT_TOKEN]);
  });

  it('reconnecting on the agent integration with the user auto-linked moves the one link for the Slack user there: welcome arrives', async () => {
    const subscriber = await session.testAgent.post('/v2/subscribers').send({ subscriberId: SUBSCRIBER_ID });
    expect(subscriber.status, JSON.stringify(subscriber.body)).to.equal(201);
    await installWithConnectButton(otherIntegration, { autoLinkUser: true });
    await installWithConnectButton(agentIntegration, { autoLinkUser: true });

    expect(await connectionIntegration()).to.equal(agentIntegration);
    // A second link would send every notification to the user twice.
    const links = await channelEndpointRepository.find({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      type: ENDPOINT_TYPES.SLACK_USER,
    });
    // Messages on the agent integration find the user through a link on that integration.
    expect(links.map((link) => [link.integrationIdentifier, link.connectionIdentifier])).to.deep.equal([
      [agentIntegration, CONNECTION_IDENTIFIER],
    ]);

    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectWelcome(dm, webhookAnswer);
  });

  it("reconnecting on the agent integration replaces the agent integration's own link for the same Slack user: welcome arrives", async () => {
    const subscriber = await session.testAgent.post('/v2/subscribers').send({ subscriberId: SUBSCRIBER_ID });
    expect(subscriber.status, JSON.stringify(subscriber.body)).to.equal(201);
    // What an agent makes for a Slack user who messages it before connecting: a subscriber and a link of its own.
    await channelEndpointRepository.create({
      identifier: `auto-provisioned-${Date.now()}`,
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      integrationIdentifier: agentIntegration,
      providerId: ChatProviderIdEnum.Slack,
      channel: ChannelTypeEnum.CHAT,
      subscriberId: 'slack-U_USER',
      contextKeys: [],
      type: ENDPOINT_TYPES.SLACK_USER,
      endpoint: { userId: 'U_USER' },
    });
    await installWithConnectButton(otherIntegration, { autoLinkUser: true });
    await installWithConnectButton(agentIntegration, { autoLinkUser: true });

    const links = await channelEndpointRepository.find({
      _environmentId: session.environment._id,
      _organizationId: session.organization._id,
      type: ENDPOINT_TYPES.SLACK_USER,
    });
    expect(
      links.map((link) => [link.integrationIdentifier, link.subscriberId, link.connectionIdentifier])
    ).to.deep.equal([[agentIntegration, SUBSCRIBER_ID, CONNECTION_IDENTIFIER]]);

    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectWelcome(dm, webhookAnswer);
  });

  it('uninstalling the app after a reconnect moved the connection removes it with its link', async () => {
    const subscriber = await session.testAgent.post('/v2/subscribers').send({ subscriberId: SUBSCRIBER_ID });
    expect(subscriber.status, JSON.stringify(subscriber.body)).to.equal(201);
    await installWithConnectButton(otherIntegration, { autoLinkUser: true });
    await installWithConnectButton(agentIntegration, { autoLinkUser: true });

    const body = JSON.stringify(buildSlackAppUninstalled({ teamId: WORKSPACE.id }));
    const uninstalled = await session.testAgent
      .post(`/v1/agents/${agentId}/webhook/${agentIntegration}`)
      .set(signSlackRequest(SIGNING_SECRET, Math.floor(Date.now() / 1000), body))
      .set('content-type', 'application/json')
      .send(body);
    expect(uninstalled.status, uninstalled.text).to.equal(200);

    const scope = { _environmentId: session.environment._id, _organizationId: session.organization._id };
    expect(await channelConnectionRepository.find({ ...scope, identifier: CONNECTION_IDENTIFIER })).to.deep.equal([]);
    expect(await channelEndpointRepository.find({ ...scope, type: ENDPOINT_TYPES.SLACK_USER })).to.deep.equal([]);
  });

  it('Connect button on another integration, disconnect, then on the agent integration: welcome arrives', async () => {
    await installWithConnectButton(otherIntegration);
    const removed = await session.testAgent.delete(`/v1/channel-connections/${CONNECTION_IDENTIFIER}`);
    expect(removed.status, JSON.stringify(removed.body)).to.equal(204);
    await installWithConnectButton(agentIntegration);

    const dm = await createEmptyDm();
    const webhookAnswer = await openMessagesTab(dm);

    await expectWelcome(dm, webhookAnswer);
  });
});
