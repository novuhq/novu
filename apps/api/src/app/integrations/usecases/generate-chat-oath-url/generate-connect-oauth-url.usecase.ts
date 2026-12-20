import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { IntegrationEntity, IntegrationRepository } from '@novu/dal';
import { ChannelTypeEnum, ChatProviderIdEnum } from '@novu/shared';
import { assertCanManageSharedConnections } from '../../../channel-connections/usecases/channel-connection.utils';
import { ConnectContextVerifier } from './connect-context-verifier.service';
import { GenerateConnectOauthUrlCommand } from './generate-connect-oauth-url.command';
import { GenerateMsTeamsOauthUrlCommand } from './generate-msteams-oath-url/generate-msteams-oauth-url.command';
import { GenerateMsTeamsOauthUrl } from './generate-msteams-oath-url/generate-msteams-oauth-url.usecase';
import { GenerateSlackOauthUrlCommand } from './generate-slack-oath-url/generate-slack-oauth-url.command';
import { GenerateSlackOauthUrl } from './generate-slack-oath-url/generate-slack-oauth-url.usecase';
import { GenerateWebexOauthUrlCommand } from './generate-webex-oath-url/generate-webex-oauth-url.command';
import { GenerateWebexOauthUrl } from './generate-webex-oath-url/generate-webex-oauth-url.usecase';

@Injectable()
export class GenerateConnectOauthUrl {
  constructor(
    private generateSlackOAuthUrl: GenerateSlackOauthUrl,
    private generateMsTeamsOAuthUrl: GenerateMsTeamsOauthUrl,
    private connectContextVerifier: ConnectContextVerifier,
    private generateWebexOAuthUrl: GenerateWebexOauthUrl,
    private integrationRepository: IntegrationRepository
  ) {}

  async execute(command: GenerateConnectOauthUrlCommand): Promise<string> {
    if (command.connectionMode === 'shared') {
      assertCanManageSharedConnections(command.canManageSharedConnections !== false);
    }

    const integration = await this.getIntegration(command);

    await this.connectContextVerifier.verify({
      integration,
      context: command.context,
      contextKeys: command.contextKeys,
      contextHash: command.contextHash,
      isContextValidated: command.isContextValidated,
    });

    switch (integration.providerId) {
      case ChatProviderIdEnum.Slack:
      case ChatProviderIdEnum.Novu:
        return this.generateSlackOAuthUrl.execute(
          GenerateSlackOauthUrlCommand.create({
            environmentId: command.environmentId,
            organizationId: command.organizationId,
            connectionIdentifier: command.connectionIdentifier,
            subscriberId: command.subscriberId,
            integration,
            context: command.context,
            contextKeys: command.contextKeys,
            scope: command.scope,
            connectionMode: command.connectionMode,
            autoLinkUser: command.autoLinkUser,
            canManageSharedConnections: command.canManageSharedConnections,
            mode: 'connect',
          })
        );

      case ChatProviderIdEnum.MsTeams:
        return this.generateMsTeamsOAuthUrl.execute(
          GenerateMsTeamsOauthUrlCommand.create({
            environmentId: command.environmentId,
            organizationId: command.organizationId,
            connectionIdentifier: command.connectionIdentifier,
            subscriberId: command.subscriberId,
            integration,
            context: command.context,
            contextKeys: command.contextKeys,
            autoLinkUser: command.autoLinkUser,
            mode: 'connect',
          })
        );

      case ChatProviderIdEnum.WebexMessaging:
        return this.generateWebexOAuthUrl.execute(
          GenerateWebexOauthUrlCommand.create({
            environmentId: command.environmentId,
            organizationId: command.organizationId,
            connectionIdentifier: command.connectionIdentifier,
            subscriberId: command.subscriberId,
            integration,
            context: command.context,
            contextKeys: command.contextKeys,
            scope: command.scope,
            connectionMode: command.connectionMode,
            autoLinkUser: command.autoLinkUser,
            canManageSharedConnections: command.canManageSharedConnections,
            mode: 'connect',
          })
        );

      default:
        throw new BadRequestException(`OAuth not supported for provider: ${integration.providerId}`);
    }
  }

  private async getIntegration(command: GenerateConnectOauthUrlCommand): Promise<IntegrationEntity> {
    const integration = await this.integrationRepository.findOne({
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      channel: ChannelTypeEnum.CHAT,
      providerId: {
        $in: [
          ChatProviderIdEnum.Slack,
          ChatProviderIdEnum.Novu,
          ChatProviderIdEnum.MsTeams,
          ChatProviderIdEnum.WebexMessaging,
        ],
      },
      identifier: command.integrationIdentifier,
    });

    if (!integration) {
      throw new NotFoundException(
        `Integration not found: ${command.integrationIdentifier} in environment ${command.environmentId}`
      );
    }

    return integration;
  }
}
