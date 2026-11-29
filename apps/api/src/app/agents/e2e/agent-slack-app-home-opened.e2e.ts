/**
 * Slack `app_home_opened` (Messages tab) → welcome message, against the in-process Slack emulator.
 *
 * Slack Marketplace review requires an app to respond when a user opens it. The webhook verifies the event,
 * answers 200, reads the DM's history and posts the agent's welcome message only while the DM is empty.
 */

import { AgentRepository } from '@novu/dal';
import { expect } from 'chai';
import { AgentTestContext, setupAgentTestContext } from './helpers/agent-test-setup';
import { signSlackRequest } from './helpers/providers/slack';
import {
  clearRecordedCalls,
  getChannelHistory,
  getEmulatorUrl,
  getRecordedCalls,
  startSlackEmulator,
  stopSlackEmulator,
} from './helpers/slack-emulator';

const POLL_TIMEOUT_MS = 10_000;
const POLL_INTERVAL_MS = 100;
/** How long to wait before concluding nothing was posted. */
const QUIET_PERIOD_MS = 1_500;

const agentRepository = new AgentRepository();

async function pollFor<T>(fn: () => Promise<T | null | undefined>): Promise<T> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }

  throw new Error(`pollFor timed out after ${POLL_TIMEOUT_MS}ms`);
}

/** A fresh, empty conversation standing in for the user's DM with the bot. */
async function createEmptyConversation(): Promise<string> {
  const res = await fetch(`${getEmulatorUrl()}/api/conversations.create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: 'Bearer xoxb-test' },
    body: new URLSearchParams({ name: `dm-${Date.now()}-${Math.floor(Math.random() * 1e6)}` }).toString(),
  });
  const body = (await res.json()) as { ok: boolean; channel?: { id: string }; error?: string };
  if (!body.ok || !body.channel) {
    throw new Error(`Failed to create emulator conversation: ${body.error ?? JSON.stringify(body)}`);
  }

  return body.channel.id;
}

function buildAppHomeOpened(opts: { channel: string; tab?: 'messages' | 'home' }) {
  const eventTs = `${Date.now() / 1000}`;

  return {
    token: 'deprecated-token',
    team_id: 'W_TEAM',
    api_app_id: 'A_E2E',
    event: {
      type: 'app_home_opened',
      user: 'U_E2E',
      channel: opts.channel,
      tab: opts.tab ?? 'messages',
      event_ts: eventTs,
    },
    type: 'event_callback',
    event_id: `Ev_home_${eventTs}`,
    event_time: Math.floor(Date.now() / 1000),
    authorizations: [{ enterprise_id: null, team_id: 'W_TEAM', user_id: 'UBOT', is_bot: true }],
  };
}

describe('Agent Slack app_home_opened welcome - emulate.dev #novu-v2', () => {
  let ctx: AgentTestContext;

  async function openAppHome(channel: string, tab: 'messages' | 'home' = 'messages') {
    const body = JSON.stringify(buildAppHomeOpened({ channel, tab }));
    const headers = signSlackRequest(ctx.signingSecret, Math.floor(Date.now() / 1000), body);

    return ctx.session.testAgent
      .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
      .set(headers)
      .set('content-type', 'application/json')
      .send(body);
  }

  async function messagesIn(channel: string) {
    return (await getChannelHistory(channel)).messages ?? [];
  }

  async function expectNothingPosted(channel: string) {
    await new Promise((resolve) => setTimeout(resolve, QUIET_PERIOD_MS));
    expect(getRecordedCalls('chat.postMessage').filter((call) => call.options.channel === channel)).to.have.length(0);
  }

  before(async () => {
    process.env.IS_CONVERSATIONAL_AGENTS_ENABLED = 'true';
    await startSlackEmulator();
  });

  after(async () => {
    await stopSlackEmulator();
  });

  beforeEach(async () => {
    ctx = await setupAgentTestContext();
    clearRecordedCalls();
  });

  it('posts the default welcome message when the DM is empty, once', async () => {
    const channel = await createEmptyConversation();
    const agent = await agentRepository.findOne({ _id: ctx.agentId, _environmentId: ctx.session.environment._id }, '*');

    const res = await openAppHome(channel);
    expect(res.status, JSON.stringify(res.body)).to.equal(200);

    const messages = await pollFor(async () => {
      const current = await messagesIn(channel);

      return current.length > 0 ? current : null;
    });
    expect(messages).to.have.length(1);
    expect(messages[0].text).to.contain(`Hi, I'm ${agent?.name}.`);
    expect(messages[0].text).to.contain('Send me a message to get started.');

    // Opening the tab again: the DM is no longer empty, so nothing else is posted.
    clearRecordedCalls();
    const again = await openAppHome(channel);
    expect(again.status).to.equal(200);
    await pollFor(async () => (getRecordedCalls('conversations.history').length > 0 ? true : null));
    await expectNothingPosted(channel);
    expect(await messagesIn(channel)).to.have.length(1);
  });

  it('posts the custom welcome message set through the API', async () => {
    const patch = await ctx.session.testAgent
      .patch(`/v1/agents/${ctx.agentIdentifier}`)
      .send({ behavior: { welcomeMessage: '  Welcome to *Ops Bot*! Ask me about incidents.  ' } });
    expect(patch.status, JSON.stringify(patch.body)).to.equal(200);
    expect(patch.body.data.behavior.welcomeMessage).to.equal('Welcome to *Ops Bot*! Ask me about incidents.');

    const channel = await createEmptyConversation();
    await openAppHome(channel);

    const messages = await pollFor(async () => {
      const current = await messagesIn(channel);

      return current.length > 0 ? current : null;
    });
    expect(messages[0].text).to.equal('Welcome to *Ops Bot*! Ask me about incidents.');
  });

  it('sends nothing when the welcome message is turned off', async () => {
    const patch = await ctx.session.testAgent
      .patch(`/v1/agents/${ctx.agentIdentifier}`)
      .send({ behavior: { welcomeMessage: null } });
    expect(patch.status, JSON.stringify(patch.body)).to.equal(200);
    expect(patch.body.data.behavior.welcomeMessage).to.equal(null);

    const channel = await createEmptyConversation();
    const res = await openAppHome(channel);

    expect(res.status).to.equal(200);
    await expectNothingPosted(channel);
    expect(getRecordedCalls('conversations.history')).to.have.length(0);
  });

  it('goes back to the default when the text is cleared', async () => {
    await ctx.session.testAgent
      .patch(`/v1/agents/${ctx.agentIdentifier}`)
      .send({ behavior: { welcomeMessage: 'Custom' } });
    const cleared = await ctx.session.testAgent
      .patch(`/v1/agents/${ctx.agentIdentifier}`)
      .send({ behavior: { welcomeMessage: '' } });

    expect(cleared.status, JSON.stringify(cleared.body)).to.equal(200);
    expect(cleared.body.data.behavior).to.not.have.property('welcomeMessage');
  });

  it('ignores Home-tab opens', async () => {
    const channel = await createEmptyConversation();
    const res = await openAppHome(channel, 'home');

    expect(res.status).to.equal(200);
    await expectNothingPosted(channel);
  });

  it('rejects an app_home_opened event with a bad signature', async () => {
    const channel = await createEmptyConversation();
    const body = JSON.stringify(buildAppHomeOpened({ channel }));
    const headers = signSlackRequest('wrong-secret', Math.floor(Date.now() / 1000), body);

    const res = await ctx.session.testAgent
      .post(`/v1/agents/${ctx.agentId}/webhook/${ctx.integrationIdentifier}`)
      .set(headers)
      .set('content-type', 'application/json')
      .send(body);

    expect(res.status).to.equal(401);
    await expectNothingPosted(channel);
  });
});
