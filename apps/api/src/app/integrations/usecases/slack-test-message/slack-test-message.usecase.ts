import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { decryptChannelConnectionAuth } from '@novu/application-generic';
import { ChannelConnectionRepository, ChannelEndpointRepository, IntegrationRepository } from '@novu/dal';
import { SlackProvider } from '@novu/providers';
import { ChatProviderIdEnum, ENDPOINT_TYPES } from '@novu/shared';
import { SlackTestMessageCommand } from './slack-test-message.command';

const TEST_MESSAGE =
  ':wave: This is a test message from Novu. Your Slack app is set up and can send notifications to your users.';

/**
 * Sends a test DM from a Slack integration to the dashboard user who installed it with the Connect button in the
 * integration store. Installing in subscriber mode links the installer's Slack user, which is where this goes.
 */
@Injectable()
export class SlackTestMessage {
  constructor(
    private integrationRepository: IntegrationRepository,
    private channelEndpointRepository: ChannelEndpointRepository,
    private channelConnectionRepository: ChannelConnectionRepository
  ) {}

  async execute(command: SlackTestMessageCommand): Promise<{ sent: true }> {
    const integration = await this.integrationRepository.findOne({
      _id: command.integrationId,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
    });
    if (!integration) throw new NotFoundException('Integration not found.');
    if (integration.providerId !== ChatProviderIdEnum.Slack) {
      throw new BadRequestException('Test messages are only for Slack integrations.');
    }

    const endpoints = await this.channelEndpointRepository.find(
      {
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        integrationIdentifier: integration.identifier,
        subscriberId: command.subscriberId,
        type: ENDPOINT_TYPES.SLACK_USER,
      },
      undefined,
      { sort: { createdAt: -1 }, limit: 1 }
    );
    const endpoint = endpoints[0];
    if (!endpoint?.connectionIdentifier) {
      throw new BadRequestException('Add the app to your Slack workspace first.');
    }

    const connection = await this.channelConnectionRepository.findOne({
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      integrationIdentifier: integration.identifier,
      identifier: endpoint.connectionIdentifier,
    });
    const token = connection?.auth ? decryptChannelConnectionAuth(connection.auth).accessToken : undefined;
    if (!token) throw new BadRequestException('Add the app to your Slack workspace again, then retry.');

    const userId = (endpoint.endpoint as { userId?: string }).userId;
    if (!userId) throw new BadRequestException('Add the app to your Slack workspace again, then retry.');

    try {
      await new SlackProvider().sendMessage({
        content: TEST_MESSAGE,
        channelData: { type: ENDPOINT_TYPES.SLACK_USER, endpoint: { userId }, token, identifier: endpoint.identifier },
      });
    } catch (error) {
      throw new BadRequestException(
        `Slack didn't take the test message: ${error instanceof Error ? error.message : 'unknown error'}`
      );
    }

    return { sent: true };
  }
}
