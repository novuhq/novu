import { BadRequestException } from '@nestjs/common';
import { SlackProvider } from '@novu/providers';
import { ChatProviderIdEnum, EmailProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { SlackTestMessageCommand } from './slack-test-message.command';
import { SlackTestMessage } from './slack-test-message.usecase';

const MOCK_INTEGRATION_ID = '69f84d848bed9b0a73216d96';
const MOCK_ENVIRONMENT_ID = '69f84d848bed9b0a73216d98';
const MOCK_ORGANIZATION_ID = '69f84d848bed9b0a73216d99';
const MOCK_USER_ID = '69f84d848bed9b0a73216d9a';

function buildHarness({
  providerId = ChatProviderIdEnum.Slack as string,
  endpoint = {
    identifier: 'endpoint-1',
    connectionIdentifier: 'connection-1',
    type: ENDPOINT_TYPES.SLACK_USER,
    endpoint: { userId: 'U123' },
  } as Record<string, unknown> | null,
  connection = { identifier: 'connection-1', auth: { accessToken: 'xoxb-token' } } as Record<string, unknown> | null,
} = {}) {
  const integrationRepository = {
    findOne: sinon.stub().resolves({ _id: MOCK_INTEGRATION_ID, providerId, identifier: 'slack' }),
  };
  const channelEndpointRepository = { find: sinon.stub().resolves(endpoint ? [endpoint] : []) };
  const channelConnectionRepository = { findOne: sinon.stub().resolves(connection) };
  const usecase = new SlackTestMessage(
    integrationRepository as any,
    channelEndpointRepository as any,
    channelConnectionRepository as any
  );

  return { usecase, integrationRepository, channelEndpointRepository, channelConnectionRepository };
}

const command = {
  environmentId: MOCK_ENVIRONMENT_ID,
  organizationId: MOCK_ORGANIZATION_ID,
  userId: MOCK_USER_ID,
  integrationId: MOCK_INTEGRATION_ID,
  subscriberId: MOCK_USER_ID,
} as SlackTestMessageCommand;

async function expectBadRequest(promise: Promise<unknown>, message: string) {
  try {
    await promise;
    expect.fail('Expected BadRequestException');
  } catch (error) {
    expect(error).to.be.instanceOf(BadRequestException);
    expect((error as BadRequestException).message).to.include(message);
  }
}

describe('SlackTestMessage', () => {
  let sendMessage: sinon.SinonStub;

  beforeEach(() => {
    sendMessage = sinon.stub(SlackProvider.prototype, 'sendMessage').resolves({ id: 'D1:1', date: '' });
  });

  afterEach(() => sinon.restore());

  it('DMs the Slack user the dashboard user installed the app as', async () => {
    const { usecase, channelEndpointRepository, channelConnectionRepository } = buildHarness();

    await usecase.execute(command);

    expect(channelEndpointRepository.find.firstCall.args[0]).to.deep.include({
      _environmentId: MOCK_ENVIRONMENT_ID,
      _organizationId: MOCK_ORGANIZATION_ID,
      integrationIdentifier: 'slack',
      subscriberId: MOCK_USER_ID,
      type: ENDPOINT_TYPES.SLACK_USER,
    });
    expect(channelConnectionRepository.findOne.firstCall.args[0]).to.deep.include({
      _environmentId: MOCK_ENVIRONMENT_ID,
      _organizationId: MOCK_ORGANIZATION_ID,
      identifier: 'connection-1',
    });
    expect(sendMessage.firstCall.args[0].channelData).to.deep.include({
      type: ENDPOINT_TYPES.SLACK_USER,
      endpoint: { userId: 'U123' },
      token: 'xoxb-token',
    });
  });

  it('refuses an integration that is not Slack', async () => {
    const { usecase } = buildHarness({ providerId: EmailProviderIdEnum.SendGrid });

    await expectBadRequest(usecase.execute(command), 'only for Slack');
    expect(sendMessage.called).to.equal(false);
  });

  it('asks to add the app first when the user has not installed it', async () => {
    const { usecase } = buildHarness({ endpoint: null });

    await expectBadRequest(usecase.execute(command), 'Add the app to your Slack workspace first');
    expect(sendMessage.called).to.equal(false);
  });

  it('reports what Slack said when it rejects the message', async () => {
    sendMessage.rejects(new Error('Slack API Error: not_in_channel'));
    const { usecase } = buildHarness();

    await expectBadRequest(usecase.execute(command), 'not_in_channel');
  });
});
