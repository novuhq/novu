/**
 * Slack channel messages the agent was not mentioned in: `onPlatformEvent` → `ctx.subscribe()` → `onMessage`, against
 * the in-process Slack emulator and a real `@novu/framework` bridge.
 */

import { AgentIntegrationRepository, AgentRepository } from '@novu/dal';
import { testServer } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import { BridgeExecutorService } from '../conversation-runtime/runtime/bridge-executor.service';
import {
  AgentTestContext,
  activityRepository,
  conversationRepository,
  must,
  setupAgentTestContext,
} from './helpers/agent-test-setup';
import { stubBridgeExecutorWithRealHttp } from './helpers/bridge-executor-test-stub';
import { BridgeServerHandle, startBridgeServer } from './helpers/bridge-server';
import { signSlackRequest } from './helpers/providers/slack';
import {
  findEmulatorChannel,
  getEmulatorUrl,
  getThreadReplies,
  startSlackEmulator,
  stopSlackEmulator,
} from './helpers/slack-emulator';

const POLL_TIMEOUT_MS = 10_000;
const QUIET_PERIOD_MS = 1_000;

const agentRepository = new AgentRepository();
const agentIntegrationRepository = new AgentIntegrationRepository();

async function waitFor(what: string, check: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  throw new Error(`Timed out waiting for ${what}`);
}

const quietPeriod = () => new Promise((resolve) => setTimeout(resolve, QUIET_PERIOD_MS));

describe('Agent Slack channel messages - emulate.dev #novu-v2', () => {
  let ctx: AgentTestContext;
  let bridge: BridgeServerHandle;
  let channelId: string;
  let platformEvents: string[];
  let messages: Array<{ text: string; history: number }>;
  let shouldSubscribe: boolean;
  let shouldUnsubscribe: boolean;

  /** Posts to the emulator, so Novu can read the message back, then sends the webhook Slack would. */
  async function postInChannel(text: string, threadTs?: string): Promise<string> {
    const posted = (await (
      await fetch(`${getEmulatorUrl()}/api/chat.postMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer xoxb-test' },
        body: JSON.stringify({ channel: channelId, text, ...(threadTs ? { thread_ts: threadTs } : {}) }),
      })
    ).json()) as { ok: boolean; ts: string };
    expect(posted.ok).to.equal(true);

    const body = JSON.stringify({
      type: 'event_callback',
      team_id: 'W_TEAM',
      api_app_id: 'A_E2E',
      event_id: `Ev_${posted.ts}`,
      event_time: Math.floor(Date.now() / 1000),
      authorizations: [{ team_id: 'W_TEAM', user_id: 'UBOT', is_bot: true }],
      event: {
        type: 'message',
        channel_type: 'channel',
        channel: channelId,
        user: 'U_ADA',
        text,
        ts: posted.ts,
        event_ts: posted.ts,
        ...(threadTs ? { thread_ts: threadTs } : {}),
      },
    });
    const res = await ctx.session.testAgent
      .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
      .set(signSlackRequest(ctx.signingSecret, Math.floor(Date.now() / 1000), body))
      .set('content-type', 'application/json')
      .send(body);
    expect(res.status, JSON.stringify(res.body)).to.equal(200);

    return posted.ts;
  }

  const findConversation = (threadTs: string) =>
    conversationRepository.findByPlatformThread(
      ctx.session.environment._id,
      ctx.session.organization._id,
      ctx.agentId,
      ctx.integrationId,
      `slack:${channelId}:${threadTs}`
    );

  async function listenTo(...forward: string[]) {
    await agentIntegrationRepository.update(
      { _agentId: ctx.agentId, _environmentId: ctx.session.environment._id },
      { $set: { platformEvents: { forward } } }
    );
  }

  before(async () => {
    process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = 'true';
    process.env.IS_AGENT_PLATFORM_EVENTS_ENABLED = 'true';
    const emulator = await startSlackEmulator();
    channelId = (await findEmulatorChannel(emulator.url, 'incidents')).id;
  });

  after(async () => {
    delete process.env.IS_AGENT_PLATFORM_EVENTS_ENABLED;
    await stopSlackEmulator();
  });

  beforeEach(async () => {
    platformEvents = [];
    messages = [];
    shouldSubscribe = false;
    shouldUnsubscribe = false;
    ctx = await setupAgentTestContext();

    bridge = await startBridgeServer({
      agentId: ctx.agentIdentifier,
      secretKey: ctx.session.apiKey,
      handlers: {
        onPlatformEvent: async (platform, event, eventCtx) => {
          if (platform !== 'slack' || !event.is('message')) return;
          platformEvents.push(event.payload.text ?? '');
          if (shouldSubscribe) await eventCtx.subscribe();
        },
        onMessage: async (message, messageCtx) => {
          messages.push({ text: message.text, history: messageCtx.history.length });
          if (shouldUnsubscribe) messageCtx.unsubscribe();
          await messageCtx.reply(`re: ${message.text}`);
        },
      },
    });

    // Mention only is the strictest reply policy: whatever reaches `onMessage` here got there by subscribing.
    await agentRepository.update(
      { _id: ctx.agentId, _environmentId: ctx.session.environment._id },
      {
        $set: {
          bridgeUrl: bridge.url,
          'behavior.acknowledgeOnReceived': false,
          'behavior.replyPolicy': 'mention_only',
        },
      }
    );

    const bridgeExecutor = testServer.getService(BridgeExecutorService);
    stubBridgeExecutorWithRealHttp(bridgeExecutor);
    // The real method without the DNS check, which refuses an in-process server.
    sinon.stub(bridgeExecutor as never, 'fireWithRetries').callsFake(async (url: string, payload: unknown) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(res.status, await res.text()).to.be.lessThan(300);

      return { body: { resume: () => undefined } };
    });
  });

  afterEach(async () => {
    sinon.restore();
    await bridge.close();
  });

  it('starts a conversation from a channel message and keeps following its thread', async () => {
    await listenTo('message.channels');
    shouldSubscribe = true;

    const threadTs = await postInChannel('the deploy is failing');
    await waitFor('the first reply', async () =>
      Boolean((await getThreadReplies(channelId, threadTs)).messages?.some((m) => m.text?.startsWith('re: the deploy')))
    );
    expect(platformEvents).to.deep.equal(['the deploy is failing']);
    expect(messages.map(({ text }) => text)).to.deep.equal(['the deploy is failing']);

    await postInChannel('still failing', threadTs);
    await waitFor('the second message', () => messages.length === 2);
    expect(messages[1].text).to.equal('still failing');
    expect(messages[1].history, 'earlier messages are in the history').to.be.greaterThan(1);
    // One message, one handler.
    expect(platformEvents).to.have.length(1);

    const conversation = must(await findConversation(threadTs), 'conversation');
    const recorded = await activityRepository.findByConversation(ctx.session.environment._id, conversation._id);
    expect(recorded.filter(({ content }) => content === 'the deploy is failing')).to.have.length(1);
  });

  it('goes back to onPlatformEvent after unsubscribe', async () => {
    await listenTo('message.channels');
    shouldSubscribe = true;
    shouldUnsubscribe = true;

    const threadTs = await postInChannel('one question');
    await waitFor(
      'the unsubscription',
      async () => (await findConversation(threadTs))?.metadata?.['__novu:threadSubscribed'] === false
    );
    shouldSubscribe = false;

    await postInChannel('talking among ourselves', threadTs);
    await waitFor('the forwarded message', () => platformEvents.length === 2);
    await quietPeriod();
    expect(messages).to.have.length(1);
  });

  it('stores nothing for a message the handler ignores, and forwards none unless they are listed by name', async () => {
    await listenTo('message.channels');
    const ignored = await postInChannel('lunch?');
    await waitFor('the forwarded message', () => platformEvents.length === 1);
    expect(await findConversation(ignored)).to.equal(null);

    await listenTo('*');
    await postInChannel('anyone?');
    await quietPeriod();
    expect(platformEvents).to.deep.equal(['lunch?']);
    expect(messages).to.have.length(0);
  });

  it('keeps one conversation when two messages of a new thread are subscribed to at once', async () => {
    await listenTo('message.channels');
    const threadTs = await postInChannel('the deploy is failing');
    const replyTs = await postInChannel('since this morning', threadTs);
    await waitFor('both events', () => platformEvents.length === 2);

    const responses = await Promise.all(
      [threadTs, replyTs].map((messageId) =>
        ctx.session.testAgent
          .post(`/v1/agents/${ctx.agentIdentifier}/integrations/${ctx.integrationIdentifier}/thread-subscriptions`)
          .send({ channelId, messageId, threadId: threadTs, workspaceId: 'W_TEAM' })
      )
    );
    expect(responses.map(({ status }) => status)).to.deep.equal([200, 200]);
    await waitFor('both turns', () => messages.length === 2);

    const conversations = await conversationRepository.find(
      {
        _environmentId: ctx.session.environment._id,
        _organizationId: ctx.session.organization._id,
        'channels.platformThreadId': `slack:${channelId}:${threadTs}`,
      },
      ['_id']
    );
    expect(conversations).to.have.length(1);
  });

  it('refuses a message that is not in the channel', async () => {
    const res = await ctx.session.testAgent
      .post(`/v1/agents/${ctx.agentIdentifier}/integrations/${ctx.integrationIdentifier}/thread-subscriptions`)
      .send({ channelId, messageId: '1.000001', workspaceId: 'W_TEAM' });

    expect(res.status, JSON.stringify(res.body)).to.equal(404);
  });
});
