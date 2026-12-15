import { expect } from 'chai';
import sinon from 'sinon';
import type { ResolvedAgentConfig } from '../../channels/agent-config-resolver.service';
import { AgentPlatformEnum } from '../../shared/enums/agent-platform.enum';
import { AgentWebhookLog, currentAgentWebhookLog, runWithAgentWebhookLog } from '../request-logs/agent-webhook-log';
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
  let ingress: PlatformEventIngress;

  beforeEach(() => {
    setIfNotExist = sinon.stub().resolves('OK');
    isEnabled = sinon.stub().resolves(true);
    deliverPlatformEvent = sinon.stub().resolves();
    resolveSubscriber = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-1' });
    const logger = { setContext: sinon.stub(), info: sinon.stub(), debug: sinon.stub(), warn: sinon.stub() };

    ingress = new PlatformEventIngress(
      logger as never,
      { setIfNotExist, cacheEnabled: () => true } as never,
      { isEnabled } as never,
      { deliverPlatformEvent } as never,
      { resolveSubscriber } as never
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

  describe('API Logs', () => {
    function startLog(config: ResolvedAgentConfig, body: unknown) {
      const log = new AgentWebhookLog({
        method: 'POST',
        url: '/v1/agents/agent-1/webhook/slack-1',
        urlPattern: '/v1/agents/:agentId/webhook/:integrationIdentifier',
        hostname: 'api.novu.co',
        ip: '',
        userAgent: '',
        body,
      });
      log.resolved({
        organizationId: config.organizationId,
        environmentId: config.environmentId,
        agentId: config.agentId,
        integrationIdentifier: config.integrationIdentifier,
        platform: config.platform,
      });

      return log;
    }

    const handleWithLog = async (
      config: ResolvedAgentConfig,
      body: unknown = linkShared,
      headers: Record<string, string> = {}
    ) => {
      const log = startLog(config, body);
      const handled = await runWithAgentWebhookLog(log, () => ingress.tryHandle(config, { body, headers } as never));
      await log.settle(1000);

      return { handled, log };
    };

    it('records a forwarded event with its event id as the transaction id, and passes the id to the bridge', async () => {
      // As the real executor does: the bridge's answer is the row's outcome.
      deliverPlatformEvent.callsFake(async () => {
        currentAgentWebhookLog()?.bridgeResponded('Bridge answered onPlatformEvent with HTTP 200');
      });

      const { handled, log } = await handleWithLog(buildConfig());

      expect(handled).to.equal(true);
      expect(log.eventId).to.equal('Ev1');
      expect(log.eventType).to.equal('link_shared');
      expect(deliverPlatformEvent.firstCall.args[2]).to.equal('Ev1');
      expect(log.outcomeTrace?.message).to.match(/^Bridge answered onPlatformEvent with HTTP 200 · subscriber /);
    });

    it('is 422 when Slack sends an event the integration does not forward', async () => {
      const { handled, log } = await handleWithLog(buildConfig({ platformEventsForward: undefined }));

      expect(handled).to.equal(false);
      expect([log.loggable, log.statusCode]).to.deep.equal([true, 422]);
      expect(log.outcomeTrace?.message).to.include('does not forward it to onPlatformEvent');
      expect(verifySlack.called).to.equal(false);
    });

    it('is 422 when platform events are not enabled for the organization', async () => {
      isEnabled.resolves(false);

      const { log } = await handleWithLog(buildConfig());

      expect([log.loggable, log.statusCode]).to.deep.equal([true, 422]);
    });

    it("records nothing for Novu's own events or for a retry", async () => {
      const own = await handleWithLog(buildConfig({ platformEventsForward: undefined }), {
        ...linkShared,
        event: { type: 'message' },
      });
      expect(own.log.loggable).to.equal(false);

      setIfNotExist.resolves(null);
      const retry = await handleWithLog(buildConfig());
      expect(retry.log.loggable).to.equal(false);
    });

    it('records no second 422 when Slack retries an event that is not forwarded or not enabled', async () => {
      const retryHeaders = { 'x-slack-retry-num': '1' };

      const notForwarded = await handleWithLog(
        buildConfig({ platformEventsForward: undefined }),
        linkShared,
        retryHeaders
      );
      expect([notForwarded.handled, notForwarded.log.loggable]).to.deep.equal([false, false]);

      isEnabled.resolves(false);
      const notEnabled = await handleWithLog(buildConfig(), linkShared, retryHeaders);
      expect([notEnabled.handled, notEnabled.log.loggable]).to.deep.equal([false, false]);
    });
  });

  it('trusts only the verified body', async () => {
    verifySlack.callsFake(async () => JSON.stringify({ ...linkShared, event: { type: 'team_join' } }));

    expect(await handle(buildConfig())).to.equal(false);
    expect(deliverPlatformEvent.called).to.equal(false);
  });
});
