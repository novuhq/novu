import { Injectable, NotFoundException } from '@nestjs/common';
import { encryptChannelConnectionAuth, InstrumentUsecase } from '@novu/application-generic';
import {
  ChannelConnectionEntity,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
  type ClientSession,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { ChannelEndpointType, ENDPOINT_TYPES } from '@novu/shared';
import { AuthDto } from '../../dtos/shared.dto';
import { validateAndNormalizeConnectionAuth } from '../channel-connection.utils';
import { UpdateChannelConnectionCommand } from './update-channel-connection.command';

/** Endpoint types an integration links each platform user to only once (the `unique_platform_user_per_integration` index). */
const PLATFORM_USER_ENDPOINT_TYPES: ChannelEndpointType[] = [ENDPOINT_TYPES.SLACK_USER, ENDPOINT_TYPES.MS_TEAMS_USER];

@Injectable()
export class UpdateChannelConnection {
  constructor(
    private readonly channelConnectionRepository: ChannelConnectionRepository,
    private readonly channelEndpointRepository: ChannelEndpointRepository,
    private readonly integrationRepository: IntegrationRepository
  ) {}

  @InstrumentUsecase()
  async execute(command: UpdateChannelConnectionCommand): Promise<ChannelConnectionEntity> {
    const targetIntegration = command.integrationIdentifier
      ? await this.findIntegration(command, command.integrationIdentifier)
      : undefined;
    const auth = await this.resolveAuth(command, targetIntegration);
    if (!targetIntegration) {
      return this.updateChannelConnection(command, auth);
    }

    // Overlapping reconnects through different integrations each write the connection and move its endpoints together,
    // or retry, so the endpoints always end on the connection's integration.
    return this.channelConnectionRepository.withTransaction(async (session) => {
      const updatedChannelConnection = await this.updateChannelConnection(command, auth, targetIntegration, session);
      await this.moveEndpointsToIntegration(command, targetIntegration, session);

      return updatedChannelConnection;
    });
  }

  /**
   * Validates rotating auth against the integration the connection will belong to before persisting.
   * Only does the extra lookups when a `refreshToken` is present.
   */
  private async resolveAuth(
    command: UpdateChannelConnectionCommand,
    targetIntegration: IntegrationEntity | undefined
  ): Promise<AuthDto> {
    if (!command.auth.refreshToken) {
      return command.auth;
    }

    if (targetIntegration) {
      return validateAndNormalizeConnectionAuth(command.auth, targetIntegration);
    }

    const connection = await this.channelConnectionRepository.findOne({
      identifier: command.identifier,
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
      ...(command.channelConnectionId ? { _id: command.channelConnectionId } : {}),
    });

    if (!connection) {
      throw new NotFoundException(`Channel connection with identifier "${command.identifier}" not found`);
    }

    const integration = await this.findIntegration(command, connection.integrationIdentifier);

    return validateAndNormalizeConnectionAuth(command.auth, integration);
  }

  private async findIntegration(
    command: UpdateChannelConnectionCommand,
    integrationIdentifier: string
  ): Promise<IntegrationEntity> {
    const integration = await this.integrationRepository.findOne({
      identifier: integrationIdentifier,
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
    });

    if (!integration) {
      throw new NotFoundException(`Integration "${integrationIdentifier}" not found`);
    }

    return integration;
  }

  /**
   * Endpoints are looked up by their integration, so every one bound to this connection follows it to its integration;
   * left behind, nothing there could reach the users they link. The integration links each platform user once, so a
   * link it already has for one of these users, such as one an agent made on its own, makes way for the one moving in.
   */
  private async moveEndpointsToIntegration(
    command: UpdateChannelConnectionCommand,
    targetIntegration: IntegrationEntity,
    session: ClientSession | null
  ): Promise<void> {
    const scope = {
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
      connectionIdentifier: command.identifier,
      integrationIdentifier: { $ne: targetIntegration.identifier },
    };
    const endpoints = await this.channelEndpointRepository.find(scope, 'type endpoint', { session });
    if (endpoints.length === 0) {
      return;
    }

    const linkedUsers = endpoints.flatMap(({ type, endpoint }) => {
      const userId = (endpoint as { userId?: string }).userId;

      return PLATFORM_USER_ENDPOINT_TYPES.includes(type) && userId ? [{ type, 'endpoint.userId': userId }] : [];
    });
    if (linkedUsers.length > 0) {
      await this.channelEndpointRepository.delete(
        {
          _organizationId: command.organizationId,
          _environmentId: command.environmentId,
          integrationIdentifier: targetIntegration.identifier,
          $or: linkedUsers,
        },
        { session }
      );
    }

    await this.channelEndpointRepository.update(
      scope,
      { $set: { integrationIdentifier: targetIntegration.identifier, providerId: targetIntegration.providerId } },
      { session }
    );
  }

  private async updateChannelConnection(
    command: UpdateChannelConnectionCommand,
    auth: AuthDto,
    targetIntegration?: IntegrationEntity,
    session: ClientSession | null = null
  ): Promise<ChannelConnectionEntity> {
    const channelConnection = await this.channelConnectionRepository.findOneAndUpdate(
      {
        identifier: command.identifier,
        _organizationId: command.organizationId,
        _environmentId: command.environmentId,
        ...(command.channelConnectionId ? { _id: command.channelConnectionId } : {}),
      },
      {
        workspace: command.workspace,
        auth: encryptChannelConnectionAuth(auth),
        ...(targetIntegration && {
          integrationIdentifier: targetIntegration.identifier,
          providerId: targetIntegration.providerId,
        }),
      },
      {
        new: true,
        session,
      }
    );

    if (!channelConnection) {
      throw new NotFoundException(`Channel connection with identifier "${command.identifier}" not found`);
    }

    return channelConnection;
  }
}
