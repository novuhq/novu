import { Injectable, NotFoundException } from '@nestjs/common';
import { encryptChannelConnectionAuth, InstrumentUsecase } from '@novu/application-generic';
import {
  ChannelConnectionEntity,
  ChannelConnectionRepository,
  ChannelEndpointRepository,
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
    const updatedChannelConnection = await this.updateChannelConnection(command, auth, targetIntegration);
    if (targetIntegration) {
      await this.moveEndpointsToConnectionIntegration(command);
    }

    return updatedChannelConnection;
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
   * Endpoints are looked up by their integration, so the ones bound to this connection follow it; left behind, nothing
   * on its integration could reach the users they link. Runs after the connection is written and moves them to where
   * the connection is, not where this call sent it: when reconnects through different integrations overlap, the last
   * one to run puts the endpoints wherever the last write left the connection, and the next reconnect finishes a move
   * that failed. The connection's integration links each platform user once, so a link it already has for one of
   * these users, such as one an agent made on its own, makes way for the one moving in.
   */
  private async moveEndpointsToConnectionIntegration(command: UpdateChannelConnectionCommand): Promise<void> {
    const connection = await this.channelConnectionRepository.findOne(
      {
        identifier: command.identifier,
        _organizationId: command.organizationId,
        _environmentId: command.environmentId,
        ...(command.channelConnectionId ? { _id: command.channelConnectionId } : {}),
      },
      'integrationIdentifier providerId'
    );
    if (!connection) {
      return;
    }

    const scope = {
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
      connectionIdentifier: command.identifier,
      integrationIdentifier: { $ne: connection.integrationIdentifier },
    };
    const endpoints = await this.channelEndpointRepository.find(scope, 'type endpoint');
    if (endpoints.length === 0) {
      return;
    }

    const linkedUsers = endpoints.flatMap(({ type, endpoint }) => {
      const userId = (endpoint as { userId?: string }).userId;

      return PLATFORM_USER_ENDPOINT_TYPES.includes(type) && userId ? [{ type, 'endpoint.userId': userId }] : [];
    });
    if (linkedUsers.length > 0) {
      await this.channelEndpointRepository.delete({
        _organizationId: command.organizationId,
        _environmentId: command.environmentId,
        integrationIdentifier: connection.integrationIdentifier,
        $or: linkedUsers,
      });
    }

    await this.channelEndpointRepository.update(scope, {
      $set: { integrationIdentifier: connection.integrationIdentifier, providerId: connection.providerId },
    });
  }

  private async updateChannelConnection(
    command: UpdateChannelConnectionCommand,
    auth: AuthDto,
    targetIntegration: IntegrationEntity | undefined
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
      }
    );

    if (!channelConnection) {
      throw new NotFoundException(`Channel connection with identifier "${command.identifier}" not found`);
    }

    return channelConnection;
  }
}
