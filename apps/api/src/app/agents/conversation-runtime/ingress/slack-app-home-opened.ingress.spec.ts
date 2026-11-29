import { expect } from 'chai';
import sinon from 'sinon';
import type { ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { isSlackAppHomeMessagesOpenedBody, SlackAppHomeOpenedIngress } from './slack-app-home-opened.ingress';

const payload = {
  type: 'event_callback',
  team_id: 'T1',
  authorizations: [{ team_id: 'T1' }],
  event: { type: 'app_home_opened', tab: 'messages', user: 'U1', channel: 'D1' },
};

function buildConfig(overrides: Partial<ResolvedAgentConfig> = {}): ResolvedAgentConfig {
  return {
    agentId: 'agent-1',
    agentName: 'Ops Bot',
    agentDescription: 'I help with on-call questions',
    environmentId: 'env-1',
    organizationId: 'org-1',
    integrationIdentifier: 'slack-1',
    credentials: { signingSecret: 'secret' },
    ...overrides,
  } as ResolvedAgentConfig;
}

describe('SlackAppHomeOpenedIngress', () => {
  let resolveSlackInstallation: sinon.SinonStub;
  let history: sinon.SinonStub;
  let postMessage: sinon.SinonStub;
  let ingress: SlackAppHomeOpenedIngress;

  beforeEach(() => {
    resolveSlackInstallation = sinon.stub().resolves({ token: 'xoxb-1', botUserId: 'B1' });
    history = sinon.stub().resolves({ messages: [] });
    postMessage = sinon.stub().resolves({ ok: true });

    const logger = { setContext: sinon.stub(), warn: sinon.stub(), info: sinon.stub() };
    ingress = new SlackAppHomeOpenedIngress(logger as never, { resolveSlackInstallation } as never);
    sinon.stub(ingress as never, 'createClient').returns({
      conversations: { history },
      chat: { postMessage },
    } as never);
  });

  afterEach(() => sinon.restore());

  const welcome = (config: ResolvedAgentConfig, body = payload) =>
    (ingress as unknown as { welcome: (c: ResolvedAgentConfig, p: unknown) => Promise<void> }).welcome(config, body);

  it('sends the default welcome into the DM when it has no messages yet', async () => {
    await welcome(buildConfig());

    expect(resolveSlackInstallation.calledOnceWithExactly('env-1', 'org-1', 'slack-1', 'T1')).to.equal(true);
    expect(history.calledOnceWithExactly({ channel: 'D1', limit: 1 })).to.equal(true);
    expect(postMessage.firstCall.args[0]).to.deep.equal({
      channel: 'D1',
      text: "Hi, I'm Ops Bot. I help with on-call questions. Send me a message to get started.",
      mrkdwn: true,
    });
  });

  it('sends the custom welcome message', async () => {
    await welcome(buildConfig({ welcomeMessage: 'Welcome aboard!' }));

    expect(postMessage.firstCall.args[0].text).to.equal('Welcome aboard!');
  });

  it('does not greet a user who already has messages with the app', async () => {
    history.resolves({ messages: [{ ts: '1.0' }] });

    await welcome(buildConfig());

    expect(postMessage.called).to.equal(false);
  });

  it('does nothing when the welcome is turned off', async () => {
    await welcome(buildConfig({ welcomeMessage: null }));

    expect(resolveSlackInstallation.called).to.equal(false);
    expect(history.called).to.equal(false);
    expect(postMessage.called).to.equal(false);
  });

  it('does nothing without a Slack installation for the workspace', async () => {
    resolveSlackInstallation.resolves(undefined);

    await welcome(buildConfig());

    expect(history.called).to.equal(false);
    expect(postMessage.called).to.equal(false);
  });

  it('drops Slack retries after verifying the request', async () => {
    const verify = sinon.stub(ingress as never, 'verify').resolves(payload as never);
    const welcomeSpy = sinon.spy(ingress as never, 'welcome');

    await ingress.handle(buildConfig(), { headers: { 'x-slack-retry-num': '1' } } as never);

    expect(verify.calledOnce).to.equal(true);
    expect(welcomeSpy.called).to.equal(false);
  });
});

describe('isSlackAppHomeMessagesOpenedBody', () => {
  it('matches a Messages-tab open', () => {
    expect(isSlackAppHomeMessagesOpenedBody(payload)).to.equal(true);
  });

  it('ignores Home-tab opens and other events', () => {
    expect(isSlackAppHomeMessagesOpenedBody({ ...payload, event: { ...payload.event, tab: 'home' } })).to.equal(false);
    expect(isSlackAppHomeMessagesOpenedBody({ ...payload, event: { type: 'message' } })).to.equal(false);
    expect(isSlackAppHomeMessagesOpenedBody(undefined)).to.equal(false);
  });
});
