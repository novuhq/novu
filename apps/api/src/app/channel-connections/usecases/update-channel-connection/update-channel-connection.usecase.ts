import { Injectable, NotFoundException } from '@nestjs/common';
import { encryptChannelConnectionAuth, InstrumentUsecase } from '@novu/application-generic';
import {
  ChannelConnectionEntity,
  ChannelConnectionRepository,
  IntegrationEntity,
  IntegrationRepository,
} from '@novu/dal';
import { AuthDto } from '../../dtos/shared.dto';
import { validateAndNormalizeConnectionAuth } from '../channel-connection.utils';
import { UpdateChannelConnectionCommand } from './update-channel-connection.command';

@Injectable()
export class UpdateChannelConnection {
  constructor(
    private readonly channelConnectionRepository: ChannelConnectionRepository,
    private readonly integrationRepository: IntegrationRepository
  ) {}

  @InstrumentUsecase()
  async execute(command: UpdateChannelConnectionCommand): Promise<ChannelConnectionEntity> {
    const targetIntegration = command.integrationIdentifier
      ? await this.findIntegration(command, command.integrationIdentifier)
      : undefined;
    const auth = await this.resolveAuth(command, targetIntegration);
    const updatedChannelConnection = await this.updateChannelConnection(command, auth, targetIntegration);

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
