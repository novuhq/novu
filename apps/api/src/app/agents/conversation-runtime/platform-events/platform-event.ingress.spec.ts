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
  let findConnection: sinon.SinonStub;
  let ingress: PlatformEventIngress;

  beforeEach(() => {
    setIfNotExist = sinon.stub().resolves('OK');
    isEnabled = sinon.stub().resolves(true);
    deliverPlatformEvent = sinon.stub().resolves();
    resolveSubscriber = sinon.stub().resolves({ outcome: 'resolved', subscriberId: 'sub-1' });
    findConnection = sinon.stub().resolves({ identifier: 'conn-t1' });
    const logger = { setContext: sinon.stub(), info: sinon.stub(), debug: sinon.stub(), warn: sinon.stub() };

    ingress = new PlatformEventIngress(
      logger as never,
      { setIfNotExist, cacheEnabled: () => true } as never,
      { isEnabled } as never,
      { deliverPlatformEvent } as never,
      { resolveSubscriber } as never,
      { findOne: findConnection } as never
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
    expect(findConnection.firstCall.args[0]).to.include({ integrationIdentifier: 'slack-1', 'workspace.id': 'T1' });
    expect(resolveSubscriber.firstCall.args[0]).to.include({
      platformUserId: 'U1',
      integrationIdentifier: 'slack-1',
      connectionScope: 'conn-t1',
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

  it('scopes the lookup to no connection when the workspace has none', async () => {
    findConnection.resolves(null);

    await handle(buildConfig());

    expect(resolveSubscriber.firstCall.args[0]).to.include({ connectionScope: null });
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
});
