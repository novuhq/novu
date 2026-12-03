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
  let ingress: PlatformEventIngress;

  beforeEach(() => {
    setIfNotExist = sinon.stub().resolves('OK');
    isEnabled = sinon.stub().resolves(true);
    deliverPlatformEvent = sinon.stub().resolves();
    const logger = { setContext: sinon.stub(), info: sinon.stub(), debug: sinon.stub(), warn: sinon.stub() };

    ingress = new PlatformEventIngress(
      logger as never,
      { setIfNotExist, cacheEnabled: () => true } as never,
      { isEnabled } as never,
      { deliverPlatformEvent } as never
    );
    verifySlack = sinon.stub(ingress as never, 'verifySlack').callsFake(async () => JSON.stringify(linkShared));
  });

  afterEach(() => sinon.restore());

  const handle = (config: ResolvedAgentConfig, body: unknown = linkShared) =>
    ingress.tryHandle(config, { body } as never);

  it('acks and delivers a forwarded event once', async () => {
    expect(await handle(buildConfig())).to.equal(true);

    expect(verifySlack.calledOnce).to.equal(true);
    const [, event] = deliverPlatformEvent.firstCall.args;
    expect(event).to.include({ id: 'Ev1', type: 'link_shared', workspaceId: 'T1', integrationIdentifier: 'slack-1' });
    expect(event.payload).to.deep.equal(linkShared.event);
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
