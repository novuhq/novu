import { UnprocessableEntityException } from '@nestjs/common';
import { ChatProviderIdEnum, EmailProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { AgentConfigResolver } from './agent-config-resolver.service';

const ENV = 'env-1';
const ORG = 'org-1';

describe('AgentConfigResolver orphaned-integration heal', () => {
  let agentIntegrationFindOne: sinon.SinonStub;
  let agentIntegrationCreate: sinon.SinonStub;
  let agentIntegrationFind: sinon.SinonStub;
  let agentIntegrationDelete: sinon.SinonStub;
  let integrationFindOne: sinon.SinonStub;
  let resolver: AgentConfigResolver;

  beforeEach(() => {
    agentIntegrationFindOne = sinon.stub().resolves(null);
    agentIntegrationCreate = sinon.stub().resolves({ _id: 'link-1' });
    agentIntegrationFind = sinon.stub().resolves([{ _id: 'link-1', _agentId: 'agent-1' }]);
    agentIntegrationDelete = sinon.stub().resolves({ acknowledged: true, deletedCount: 1 });
    integrationFindOne = sinon.stub().resolves({
      _id: 'integration-1',
      identifier: 'teams-1',
      providerId: ChatProviderIdEnum.MsTeams,
      credentials: {},
    });

    const agentRepository = {
      findByIdForWebhook: sinon.stub().resolves({
        _id: 'agent-1',
        identifier: 'agent-one',
        name: 'Agent One',
        active: true,
        _environmentId: ENV,
        _organizationId: ORG,
      }),
    };
    const logger = { setContext: sinon.stub(), warn: sinon.stub(), info: sinon.stub() };

    resolver = new AgentConfigResolver(
      agentRepository as never,
      {
        findOne: agentIntegrationFindOne,
        create: agentIntegrationCreate,
        find: agentIntegrationFind,
        delete: agentIntegrationDelete,
      } as never,
      { findOne: integrationFindOne } as never,
      { findOne: sinon.stub().resolves(null) } as never,
      { findById: sinon.stub().resolves({ _id: ORG }) } as never,
      {} as never,
      logger as never
    );
  });

  it('does not write a link while resolving an inbound webhook', async () => {
    const config = await resolver.resolve('agent-1', 'teams-1', { source: 'webhook_message' });

    expect(config.pendingAgentIntegrationLink).to.equal(true);
    expect(agentIntegrationCreate.called).to.equal(false);
  });

  it('writes the pending link once the caller has verified the request', async () => {
    const config = await resolver.resolve('agent-1', 'teams-1', { source: 'webhook_message' });

    await resolver.persistPendingAgentIntegrationLink(config);

    expect(agentIntegrationCreate.calledOnce).to.equal(true);
    expect(agentIntegrationCreate.firstCall.args[0]).to.deep.equal({
      _agentId: 'agent-1',
      _integrationId: 'integration-1',
      _environmentId: ENV,
      _organizationId: ORG,
    });
    expect(agentIntegrationDelete.called).to.equal(false);
  });

  it('removes its own link when another agent linked the integration first', async () => {
    agentIntegrationFind.resolves([{ _id: 'link-0', _agentId: 'agent-2' }]);

    const config = await resolver.resolve('agent-1', 'teams-1', { source: 'webhook_message' });
    await resolver.persistPendingAgentIntegrationLink(config);

    expect(agentIntegrationDelete.calledOnce).to.equal(true);
    expect(agentIntegrationDelete.firstCall.args[0]).to.deep.equal({
      _id: 'link-1',
      _environmentId: ENV,
      _organizationId: ORG,
    });
  });

  it('does nothing for a config whose link already exists', async () => {
    agentIntegrationFindOne.onFirstCall().resolves({ _id: 'link-1', _agentId: 'agent-1' });

    const config = await resolver.resolve('agent-1', 'teams-1', { source: 'webhook_message' });
    await resolver.persistPendingAgentIntegrationLink(config);

    expect(config.pendingAgentIntegrationLink).to.equal(undefined);
    expect(agentIntegrationCreate.called).to.equal(false);
  });

  it('rejects an integration already linked to another agent', async () => {
    // active link for this agent, tombstone lookup, then the integration-wide lookup
    agentIntegrationFindOne.onThirdCall().resolves({ _id: 'link-2', _agentId: 'agent-2' });

    const err = await resolver.resolve('agent-1', 'teams-1', { source: 'webhook_message' }).catch((e) => e);

    expect(err).to.be.instanceOf(UnprocessableEntityException);
    expect(agentIntegrationCreate.called).to.equal(false);
  });

  it('never heals for a source other than an inbound message', async () => {
    const err = await resolver.resolve('agent-1', 'teams-1', { source: 'webhook_verification' }).catch((e) => e);

    expect(err).to.be.instanceOf(UnprocessableEntityException);
  });

  it('rejects a provider that is not an agent platform before looking at links', async () => {
    integrationFindOne.resolves({
      _id: 'integration-2',
      identifier: 'sendgrid-1',
      providerId: EmailProviderIdEnum.SendGrid,
      credentials: {},
    });

    const err = await resolver.resolve('agent-1', 'sendgrid-1', { source: 'webhook_message' }).catch((e) => e);

    expect(err).to.be.instanceOf(UnprocessableEntityException);
    expect(agentIntegrationFindOne.called).to.equal(false);
  });
});
