import { ChannelConnectionRepository, ChannelEndpointRepository, IntegrationRepository } from '@novu/dal';
import { ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { UpdateChannelConnectionCommand } from './update-channel-connection.command';
import { UpdateChannelConnection } from './update-channel-connection.usecase';

const ENVIRONMENT_ID = 'env-id-123';
const ORGANIZATION_ID = 'org-id-456';
const CONNECTION_IDENTIFIER = 'workspace-connection';
const OLD_INTEGRATION = 'slack-old';
const NEW_INTEGRATION = 'slack-new';
const USER_LINK = { type: ENDPOINT_TYPES.SLACK_USER, endpoint: { userId: 'U012AB3CD' } };
const CHANNEL_LINK = { type: ENDPOINT_TYPES.SLACK_CHANNEL, endpoint: { channelId: 'C012AB3CD' } };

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
    // Where the connection is once written.
    channelConnectionRepository.findOne.resolves({
      identifier: CONNECTION_IDENTIFIER,
      integrationIdentifier: NEW_INTEGRATION,
      providerId: ChatProviderIdEnum.Novu,
    } as any);
    channelConnectionRepository.findOneAndUpdate.resolves({ identifier: CONNECTION_IDENTIFIER } as any);
    channelEndpointRepository.find.resolves([USER_LINK, CHANNEL_LINK] as any);
    channelEndpointRepository.delete.resolves({ acknowledged: true, deletedCount: 0 } as any);
    channelEndpointRepository.update.resolves({ matched: 2, modified: 2 });

    usecase = new UpdateChannelConnection(
      channelConnectionRepository as any,
      channelEndpointRepository as any,
      integrationRepository as any
    );
  });

  it("moves the connection's endpoints to its integration after writing it", async () => {
    await usecase.execute(command(NEW_INTEGRATION));

    expect(channelEndpointRepository.update.calledOnce).to.be.true;
    const [query, update] = channelEndpointRepository.update.firstCall.args;
    expect(query).to.deep.equal({
      _organizationId: ORGANIZATION_ID,
      _environmentId: ENVIRONMENT_ID,
      connectionIdentifier: CONNECTION_IDENTIFIER,
      integrationIdentifier: { $ne: NEW_INTEGRATION },
    });
    expect(update).to.deep.equal({
      $set: { integrationIdentifier: NEW_INTEGRATION, providerId: ChatProviderIdEnum.Novu },
    });
    expect(channelEndpointRepository.update.calledAfter(channelConnectionRepository.findOneAndUpdate)).to.be.true;
  });

  it('follows the connection to where an overlapping reconnect left it, not where this call sent it', async () => {
    channelConnectionRepository.findOne.resolves({
      identifier: CONNECTION_IDENTIFIER,
      integrationIdentifier: OLD_INTEGRATION,
      providerId: ChatProviderIdEnum.Slack,
    } as any);

    await usecase.execute(command(NEW_INTEGRATION));

    const [query, update] = channelEndpointRepository.update.firstCall.args;
    expect(query).to.deep.include({ integrationIdentifier: { $ne: OLD_INTEGRATION } });
    expect(update).to.deep.equal({
      $set: { integrationIdentifier: OLD_INTEGRATION, providerId: ChatProviderIdEnum.Slack },
    });
  });

  it("removes the target integration's own link for a user whose link moves in, before moving it", async () => {
    await usecase.execute(command(NEW_INTEGRATION));

    expect(channelEndpointRepository.delete.calledOnce).to.be.true;
    expect(channelEndpointRepository.delete.firstCall.args[0]).to.deep.equal({
      _organizationId: ORGANIZATION_ID,
      _environmentId: ENVIRONMENT_ID,
      integrationIdentifier: NEW_INTEGRATION,
      $or: [{ type: ENDPOINT_TYPES.SLACK_USER, 'endpoint.userId': 'U012AB3CD' }],
    });
    expect(channelEndpointRepository.delete.calledBefore(channelEndpointRepository.update)).to.be.true;
  });

  it('removes nothing from the target integration when no user link moves in', async () => {
    channelEndpointRepository.find.resolves([CHANNEL_LINK] as any);

    await usecase.execute(command(NEW_INTEGRATION));

    expect(channelEndpointRepository.delete.called).to.be.false;
    expect(channelEndpointRepository.update.calledOnce).to.be.true;
  });

  it('writes just the connection when its endpoints are already on its integration', async () => {
    channelEndpointRepository.find.resolves([]);

    await usecase.execute(command(NEW_INTEGRATION));

    expect(channelEndpointRepository.delete.called).to.be.false;
    expect(channelEndpointRepository.update.called).to.be.false;
    expect(channelConnectionRepository.findOneAndUpdate.calledOnce).to.be.true;
  });

  it('leaves the endpoints alone when no integration is given', async () => {
    await usecase.execute(command());

    expect(channelEndpointRepository.find.called).to.be.false;
    expect(channelEndpointRepository.update.called).to.be.false;
    expect(channelConnectionRepository.findOneAndUpdate.calledOnce).to.be.true;
  });

  it('fails after writing the connection when moving its endpoints fails, for the next reconnect to finish', async () => {
    channelEndpointRepository.update.rejects(new Error('connection lost'));

    let thrown: unknown;
    try {
      await usecase.execute(command(NEW_INTEGRATION));
    } catch (err) {
      thrown = err;
    }

    expect((thrown as Error).message).to.equal('connection lost');
    expect(channelConnectionRepository.findOneAndUpdate.calledOnce).to.be.true;
  });
});
