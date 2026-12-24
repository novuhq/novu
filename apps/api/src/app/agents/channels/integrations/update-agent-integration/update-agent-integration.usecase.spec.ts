import { BadRequestException } from '@nestjs/common';
import { expect } from 'chai';
import sinon from 'sinon';
import { UpdateAgentIntegrationCommand } from './update-agent-integration.command';
import { UpdateAgentIntegration } from './update-agent-integration.usecase';

const slackA = { _id: 'int-a', identifier: 'slack-a', name: 'A', providerId: 'slack', active: true, credentials: {} };
const slackB = { _id: 'int-b', identifier: 'slack-b', name: 'B', providerId: 'slack', active: true, credentials: {} };

describe('UpdateAgentIntegration', () => {
  let updateOne: sinon.SinonStub;
  let usecase: UpdateAgentIntegration;

  beforeEach(() => {
    updateOne = sinon.stub().resolves();
    const link = { _id: 'link-1', _agentId: 'agent-1', _integrationId: 'int-a' };
    const agentIntegrationRepository = {
      findOne: sinon.stub().callsFake(async (query: { _id?: string }) => (query._id === 'link-1' ? link : null)),
      updateOne,
      delete: sinon.stub().resolves(),
      findById: sinon.stub().resolves(link),
    };
    const integrationRepository = {
      findOne: sinon
        .stub()
        .callsFake(async (query: { identifier?: string; _id?: string }) =>
          query.identifier === 'slack-b' ? slackB : query._id === 'int-a' ? slackA : null
        ),
    };

    usecase = new UpdateAgentIntegration(
      { findOne: sinon.stub().resolves({ _id: 'agent-1', identifier: 'support', name: 'Support' }) } as never,
      integrationRepository as never,
      agentIntegrationRepository as never,
      { record: sinon.stub().resolves() } as never,
      { isEnabled: sinon.stub().resolves(true) } as never
    );
  });

  afterEach(() => sinon.restore());

  const command = (overrides: Partial<UpdateAgentIntegrationCommand>) =>
    ({
      environmentId: 'env-1',
      organizationId: 'org-1',
      userId: 'user-1',
      agentIdentifier: 'support',
      agentIntegrationId: 'link-1',
      ...overrides,
    }) as UpdateAgentIntegrationCommand;

  it('changes nothing when the platform events are rejected', async () => {
    const error = await usecase
      .execute(command({ integrationIdentifier: 'slack-b', platformEventsForward: ['message'] }))
      .catch((err: unknown) => err);

    expect(error).to.be.instanceOf(BadRequestException);
    expect(updateOne.called).to.equal(false);
  });

  it('saves a valid allowlist', async () => {
    await usecase.execute(command({ platformEventsForward: ['link_shared', ' link_shared'] }));

    expect(updateOne.firstCall.args[1]).to.deep.equal({ $set: { platformEvents: { forward: ['link_shared'] } } });
  });
});
