import { AgentEntity, AgentIntegrationRepository, AgentRepository, IntegrationRepository } from '@novu/dal';
import { AgentSubscriberAccessEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';

import { AgentChannelSyncPlanner } from './agent-channel-sync-planner';
import { SyncAgentToEnvironment } from './sync-agent-to-environment.usecase';

describe('SyncAgentToEnvironment', () => {
  let usecase: SyncAgentToEnvironment;
  let agentRepository: {
    findOne: sinon.SinonStub;
    create: sinon.SinonStub;
    update: sinon.SinonStub;
  };

  const sourceAgent = {
    _id: 'source-agent-id',
    name: 'Agent',
    identifier: 'support-agent',
    description: 'Help',
    behavior: { acknowledgeOnReceived: true },
    runtime: 'self-hosted',
    active: true,
    createdBy: 'user-id',
  } as AgentEntity;

  beforeEach(() => {
    agentRepository = {
      findOne: sinon.stub(),
      create: sinon.stub().callsFake(async (payload) => ({ ...payload, _id: 'target-agent-id' })),
      update: sinon.stub().resolves(),
    };

    usecase = new SyncAgentToEnvironment(
      agentRepository as unknown as AgentRepository,
      {
        listLinkedIntegrations: sinon.stub().resolves([]),
        createOrReviveLink: sinon.stub(),
        softDisconnect: sinon.stub(),
      } as unknown as AgentIntegrationRepository,
      { find: sinon.stub().resolves([]), create: sinon.stub() } as unknown as IntegrationRepository,
      { plan: sinon.stub().resolves({ link: [], unlink: [] }) } as unknown as AgentChannelSyncPlanner
    );

    agentRepository.findOne.onFirstCall().resolves(sourceAgent);
    agentRepository.findOne.onSecondCall().resolves(null);
  });

  it('defaults missing behavior.subscriberAccess when promoting an agent', async () => {
    await usecase.execute({
      agentIdentifier: 'support-agent',
      environmentId: 'dev-env',
      targetEnvironmentId: 'prod-env',
      organizationId: 'org-id',
    });

    expect(agentRepository.create.calledOnce).to.be.true;
    const createPayload = agentRepository.create.firstCall.args[0];

    expect(createPayload.behavior.subscriberAccess).to.equal(AgentSubscriberAccessEnum.RESTRICTED);
    expect(createPayload.behavior.acknowledgeOnReceived).to.equal(true);
  });
});