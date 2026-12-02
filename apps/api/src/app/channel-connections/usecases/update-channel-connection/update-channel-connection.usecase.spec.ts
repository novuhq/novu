import { ChannelConnectionRepository, ChannelEndpointRepository, IntegrationRepository } from '@novu/dal';
import { ChatProviderIdEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { UpdateChannelConnectionCommand } from './update-channel-connection.command';
import { UpdateChannelConnection } from './update-channel-connection.usecase';

const ENVIRONMENT_ID = 'env-id-123';
const ORGANIZATION_ID = 'org-id-456';
const CONNECTION_IDENTIFIER = 'workspace-connection';
const OLD_INTEGRATION = 'slack-old';
const NEW_INTEGRATION = 'slack-new';

const duplicateKeyError = () => Object.assign(new Error('E11000 duplicate key error'), { code: 11000 });

describe('UpdateChannelConnection', () => {
  const previousEncryptionKey = process.env.STORE_ENCRYPTION_KEY;
  let channelConnectionRepository: sinon.SinonStubbedInstance<ChannelConnectionRepository>;
  let channelEndpointRepository: sinon.SinonStubbedInstance<ChannelEndpointRepository>;
  let integrationRepository: sinon.SinonStubbedInstance<IntegrationRepository>;
  let usecase: UpdateChannelConnection;

  before(() => {
    process.env.STORE_ENCRYPTION_KEY = previousEncryptionKey || 'XgVGHwIk^42&8v&xFowz1mp6^P3r*9l0';
  });

  after(() => {
    if (previousEncryptionKey === undefined) {
      delete process.env.STORE_ENCRYPTION_KEY;
    } else {
      process.env.STORE_ENCRYPTION_KEY = previousEncryptionKey;
    }
  });

  const command = (integrationIdentifier?: string) =>
    UpdateChannelConnectionCommand.create({
      identifier: CONNECTION_IDENTIFIER,
      organizationId: ORGANIZATION_ID,
      environmentId: ENVIRONMENT_ID,
      integrationIdentifier,
      workspace: { id: 'T012AB3CD', name: 'Workspace' },
      auth: { accessToken: 'xoxb-new-token' },
    });

  beforeEach(() => {
    channelConnectionRepository = sinon.createStubInstance(ChannelConnectionRepository);
    channelEndpointRepository = sinon.createStubInstance(ChannelEndpointRepository);
    integrationRepository = sinon.createStubInstance(IntegrationRepository);

    integrationRepository.findOne.resolves({
      identifier: NEW_INTEGRATION,
      providerId: ChatProviderIdEnum.Novu,
    } as any);
    channelConnectionRepository.findOne.resolves({
      identifier: CONNECTION_IDENTIFIER,
      integrationIdentifier: OLD_INTEGRATION,
    } as any);
    channelConnectionRepository.findOneAndUpdate.resolves({ identifier: CONNECTION_IDENTIFIER } as any);
    channelEndpointRepository.update.resolves({ matched: 1, modified: 1 });

    usecase = new UpdateChannelConnection(
      channelConnectionRepository as any,
      channelEndpointRepository as any,
      integrationRepository as any
    );
  });

  it("moves the connection's endpoints to the integration it moves to, before writing the connection", async () => {
    await usecase.execute(command(NEW_INTEGRATION));

    expect(channelEndpointRepository.update.calledOnce).to.be.true;
    const [query, update] = channelEndpointRepository.update.firstCall.args;
    expect(query).to.deep.equal({
      _organizationId: ORGANIZATION_ID,
      _environmentId: ENVIRONMENT_ID,
      connectionIdentifier: CONNECTION_IDENTIFIER,
      integrationIdentifier: OLD_INTEGRATION,
    });
    expect(update).to.deep.equal({
      $set: { integrationIdentifier: NEW_INTEGRATION, providerId: ChatProviderIdEnum.Novu },
    });
    expect(channelEndpointRepository.update.calledBefore(channelConnectionRepository.findOneAndUpdate)).to.be.true;
  });

  it('leaves the endpoints alone when the connection stays on its integration', async () => {
    channelConnectionRepository.findOne.resolves({
      identifier: CONNECTION_IDENTIFIER,
      integrationIdentifier: NEW_INTEGRATION,
    } as any);

    await usecase.execute(command(NEW_INTEGRATION));

    expect(channelEndpointRepository.update.called).to.be.false;
    expect(channelConnectionRepository.findOneAndUpdate.calledOnce).to.be.true;
  });

  it('leaves the endpoints alone when no integration is given', async () => {
    await usecase.execute(command());

    expect(channelEndpointRepository.update.called).to.be.false;
    expect(channelConnectionRepository.findOneAndUpdate.calledOnce).to.be.true;
  });

  it('moves the other endpoints one by one when the target integration already links one of the users', async () => {
    channelEndpointRepository.update.rejects(duplicateKeyError());
    channelEndpointRepository.find.resolves([{ _id: 'colliding' }, { _id: 'free' }] as any);
    channelEndpointRepository.updateOne
      .withArgs(sinon.match({ _id: 'colliding' }), sinon.match.any)
      .rejects(duplicateKeyError());
    channelEndpointRepository.updateOne
      .withArgs(sinon.match({ _id: 'free' }), sinon.match.any)
      .resolves({ matched: 1, modified: 1 });

    await usecase.execute(command(NEW_INTEGRATION));

    expect(channelEndpointRepository.updateOne.callCount).to.equal(2);
    expect(channelConnectionRepository.findOneAndUpdate.calledOnce).to.be.true;
  });

  it('does not write the connection when moving its endpoints fails for another reason', async () => {
    channelEndpointRepository.update.rejects(new Error('connection lost'));

    let thrown: unknown;
    try {
      await usecase.execute(command(NEW_INTEGRATION));
    } catch (err) {
      thrown = err;
    }

    expect((thrown as Error).message).to.equal('connection lost');
    expect(channelConnectionRepository.findOneAndUpdate.called).to.be.false;
  });
});
