import { expect } from 'chai';
import sinon from 'sinon';
import type { ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { PlatformEventIngress } from './platform-event.ingress';

const linkShared = {
  type: 'event_callback',
  event_id: 'Ev1',
  team_id: 'T1',
  event: {
    type: 'link_shared',
    channel: 'C1',
    user: 'U1',
    message_ts: '1.2',
    links: [{ domain: 'a.com', url: 'https://a.com/1' }],
  },
};

function buildConfig(overrides: Partial<ResolvedAgentConfig> = {}): ResolvedAgentConfig {
  return {
    platform: AgentPlatformEnum.SLACK,
    agentId: 'agent-1',
    agentIdentifier: 'support',
    environmentId: 'env-1',
    organizationId: 'org-1',
    integrationIdentifier: 'slack-1',
    credentials: { signingSecret: 'secret' },
    isKeyless: false,
    isHumanRelay: false,
    isManaged: false,
    platformEventsForward: ['link_shared'],
    ...overrides,
  } as ResolvedAgentConfig;
}

describe('PlatformEventIngress', () => {
  let setIfNotExist: sinon.SinonStub;
  let isEnabled: sinon.SinonStub;
  let deliverPlatformEvent: sinon.SinonStub;
  let verifySlack: sinon.SinonStub;
  let resolveSubscriber: sinon.SinonStub;
  let resolveSlackInstallation: sinon.SinonStub;
  let ingress: PlatformEventIngress;

  beforeEach(() => {
    setIfNotExist = sinon.stub().resolves('OK');
    isEnabled = sinon.stub().resolves(true);
    deliverPlatformEvent = sinon.stub().resolves();
    resolveSubscriber = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-1' });
    resolveSlackInstallation = sinon.stub().resolves({ token: 'xoxb-1', botUserId: 'UBOT' });
    const logger = { setContext: sinon.stub(), info: sinon.stub(), debug: sinon.stub(), warn: sinon.stub() };

    ingress = new PlatformEventIngress(
      logger as never,
      { setIfNotExist, cacheEnabled: () => true } as never,
      { isEnabled } as never,
      { deliverPlatformEvent } as never,
      { resolveSubscriber } as never,
      { resolveSlackInstallation } as never
    );
    verifySlack = sinon.stub(ingress as never, 'verifySlack').callsFake(async () => JSON.stringify(linkShared));
  });

  afterEach(() => sinon.restore());

  // Delivery runs after the ack; let it finish before asserting on it.
  const handle = async (config: ResolvedAgentConfig, body: unknown = linkShared) => {
    const handled = await ingress.tryHandle(config, { body } as never);
    await new Promise((resolve) => setImmediate(resolve));

    return handled;
  };

  it('acks and delivers a forwarded event once', async () => {
    expect(await handle(buildConfig())).to.equal(true);

    expect(verifySlack.calledOnce).to.equal(true);
    const [, event] = deliverPlatformEvent.firstCall.args;
    expect(event).to.include({
      id: 'Ev1',
      type: 'link_shared',
      workspaceId: 'T1',
      subscriberId: 'sub-1',
      integrationIdentifier: 'slack-1',
    });
    expect(resolveSubscriber.firstCall.args[0]).to.include({
      platformUserId: 'U1',
      integrationIdentifier: 'slack-1',
      platformWorkspaceId: 'T1',
    });
    expect(event.payload).to.deep.equal(linkShared.event);
  });

  it('delivers subscriberId null when the user is not linked or the lookup fails', async () => {
    resolveSubscriber.onFirstCall().resolves({ outcome: 'not_found' });
    resolveSubscriber.onSecondCall().rejects(new Error('mongo down'));

    await handle(buildConfig());
    setIfNotExist.resolves('OK');
    verifySlack.callsFake(async () => JSON.stringify({ ...linkShared, event_id: 'Ev2' }));
    await handle(buildConfig(), { ...linkShared, event_id: 'Ev2' });

    expect(deliverPlatformEvent.getCalls().map((call) => call.args[1].subscriberId)).to.deep.equal([null, null]);
  });

  it('passes a null workspace when the event names none', async () => {
    const { team_id: _teamId, ...withoutTeam } = linkShared;
    verifySlack.callsFake(async () => JSON.stringify(withoutTeam));

    await handle(buildConfig(), withoutTeam);

    expect(resolveSubscriber.firstCall.args[0]).to.include({ platformWorkspaceId: null });
  });

  it('drops a retry of an event already delivered', async () => {
    setIfNotExist.resolves(null);

    expect(await handle(buildConfig())).to.equal(true);
    expect(deliverPlatformEvent.called).to.equal(false);
  });

  it('leaves the request to the Chat SDK when nothing is forwarded', async () => {
    expect(await handle(buildConfig({ platformEventsForward: undefined }))).to.equal(false);
    expect(await handle(buildConfig({ platformEventsForward: ['team_join'] }))).to.equal(false);
    expect(
      await handle(buildConfig({ platformEventsForward: ['*'] }), { ...linkShared, event: { type: 'message' } })
    ).to.equal(false);
    expect(isEnabled.called).to.equal(false);
    expect(verifySlack.called).to.equal(false);
  });

  it('does nothing when the flag is off or the app is not the customer’s', async () => {
    isEnabled.resolves(false);
    expect(await handle(buildConfig())).to.equal(false);

    isEnabled.resolves(true);
    expect(await handle(buildConfig({ isKeyless: true }))).to.equal(false);
    expect(await handle(buildConfig({ isManaged: true }))).to.equal(false);
    expect(deliverPlatformEvent.called).to.equal(false);
  });

  it('trusts only the verified body', async () => {
    verifySlack.callsFake(async () => JSON.stringify({ ...linkShared, event: { type: 'team_join' } }));

    expect(await handle(buildConfig())).to.equal(false);
    expect(deliverPlatformEvent.called).to.equal(false);
  });

  describe('forwardMessages', () => {
    const slackMessage = (raw: Record<string, unknown> = {}, author: Record<string, unknown> = {}) =>
      ({
        author: { userId: 'U1', isBot: false, isMe: false, ...author },
        raw: { type: 'message', channel: 'C1', channel_type: 'channel', user: 'U1', team: 'T_HOME', ts: '2.1', ...raw },
      }) as never;
    const envelope = { api_app_id: 'A1', team_id: 'T_HOME', authorizations: [{ team_id: 'T1' }] };
    const forward = (config: ResolvedAgentConfig, ...messages: never[]) =>
      ingress.runAsWebhookReceiver(AgentPlatformEnum.SLACK, envelope, () => ingress.forwardMessages(config, messages));
    const listening = buildConfig({ platformEventsForward: ['message.channels'] });

    it('delivers the message as a `message` event of the workspace the app is installed in', async () => {
      await forward(listening, slackMessage());

      const [, event] = deliverPlatformEvent.firstCall.args;
      expect(event).to.include({ id: 'message:C1:2.1', type: 'message', workspaceId: 'T1', subscriberId: 'sub-1' });
      expect(event.payload).to.include({ channel: 'C1', ts: '2.1' });
      expect(resolveSubscriber.firstCall.args[0]).to.include({ platformUserId: 'U1', platformWorkspaceId: 'T1' });
    });

    it('delivers a burst one by one, oldest first', async () => {
      await forward(listening, slackMessage({ ts: '2.1' }), slackMessage({ ts: '2.2' }));

      expect(deliverPlatformEvent.getCalls().map((call) => call.args[1].payload.ts)).to.deep.equal(['2.1', '2.2']);
    });

    it('delivers only the channel types that are listed by name', async () => {
      await forward(listening, slackMessage({ channel_type: 'group' }), slackMessage({ channel_type: 'im' }));
      await forward(buildConfig({ platformEventsForward: ['*'] }), slackMessage());
      await forward(buildConfig({ platformEventsForward: undefined }), slackMessage());
      expect(deliverPlatformEvent.called).to.equal(false);

      await forward(
        buildConfig({ platformEventsForward: ['*', 'message.groups'] }),
        slackMessage({ channel_type: 'group' })
      );
      expect(deliverPlatformEvent.calledOnce).to.equal(true);
    });

    it('does nothing when the flag is off or the app is not the customer’s', async () => {
      await forward(buildConfig({ platformEventsForward: ['message.channels'], isManaged: true }), slackMessage());
      isEnabled.resolves(false);
      await forward(listening, slackMessage());

      expect(deliverPlatformEvent.called).to.equal(false);
    });

    it('never delivers the agent’s own messages, so a handler that answers everything cannot loop', async () => {
      const bot = { userId: 'B1', isBot: true };

      await forward(listening, slackMessage({}, { isMe: true }));
      await forward(listening, slackMessage({ app_id: 'A1', user: undefined }, bot));
      await forward(listening, slackMessage({ bot_profile: { app_id: 'A1' } }, bot));
      await forward(listening, slackMessage({}, { userId: 'UBOT', isBot: true }));
      resolveSlackInstallation.resolves({ token: 'xoxb-1' });
      await forward(listening, slackMessage({}, bot));

      expect(deliverPlatformEvent.called).to.equal(false);
    });

    it('delivers messages from other bots', async () => {
      await forward(listening, slackMessage({ app_id: 'A2' }, { userId: 'U2', isBot: true }));
      await forward(listening, slackMessage({}, { userId: 'U2', isBot: true }));

      expect(deliverPlatformEvent.callCount).to.equal(2);
    });
  });
});
