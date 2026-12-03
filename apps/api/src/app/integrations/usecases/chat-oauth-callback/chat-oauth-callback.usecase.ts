import { BadRequestException, Injectable } from '@nestjs/common';
import { ChatProviderIdEnum } from '@novu/shared';
import { NovuTokens } from '../../../shared/services/novu-tokens.service';
import { ChatOAuthState, verifyChatOAuthState } from '../generate-chat-oath-url/chat-oauth-state';
import { ChatOauthCallbackCommand } from './chat-oauth-callback.command';
import { ChatOauthCallbackResult } from './chat-oauth-callback.response';
import { MsTeamsOauthCallbackCommand } from './msteams-oauth-callback/msteams-oauth-callback.command';
import { MsTeamsOauthCallback } from './msteams-oauth-callback/msteams-oauth-callback.usecase';
import { SlackOauthCallbackCommand } from './slack-oauth-callback/slack-oauth-callback.command';
import { SlackOauthCallback } from './slack-oauth-callback/slack-oauth-callback.usecase';
import { WebexOauthCallbackCommand } from './webex-oauth-callback/webex-oauth-callback.command';
import { WebexOauthCallback } from './webex-oauth-callback/webex-oauth-callback.usecase';

@Injectable()
export class ChatOauthCallback {
  constructor(
    private slackOauthCallback: SlackOauthCallback,
    private msTeamsOauthCallback: MsTeamsOauthCallback,
    private webexOauthCallback: WebexOauthCallback,
    private novuTokens: NovuTokens
  ) {}

  async execute(command: ChatOauthCallbackCommand): Promise<ChatOauthCallbackResult> {
    const stateData = verifyChatOAuthState(this.novuTokens, command.state);

    switch (stateData.providerId) {
      case ChatProviderIdEnum.Slack:
      case ChatProviderIdEnum.Novu:
        if (!command.providerCode) {
          throw new BadRequestException('Missing required parameter: code');
        }

        return await this.slackOauthCallback.execute(
          SlackOauthCallbackCommand.create({ providerCode: command.providerCode }),
          stateData
        );

      case ChatProviderIdEnum.MsTeams:
        return await this.msTeamsOauthCallback.execute(
          MsTeamsOauthCallbackCommand.create({
            tenant: command.tenant,
            adminConsent: command.adminConsent,
            providerCode: command.providerCode,
          }),
          stateData
        );

      case ChatProviderIdEnum.WebexMessaging:
        if (!command.providerCode) {
          throw new BadRequestException('Missing required parameter: code');
        }

        return await this.webexOauthCallback.execute(
          WebexOauthCallbackCommand.create({ providerCode: command.providerCode }),
          stateData
        );

      default:
        throw new BadRequestException(`OAuth callback not supported for provider: ${stateData.providerId}`);
    }
  }

  /**
   * Agent Inbox Slack failures land on the public result page. Every other callback, and a state
   * this API did not sign, keeps its error.
   */
  async resolveHumanRelayErrorRedirect(state: string): Promise<string | null> {
    let stateData: ChatOAuthState;
    try {
      stateData = verifyChatOAuthState(this.novuTokens, state);
    } catch {
      return null;
    }

    return this.slackOauthCallback.resolveHumanRelayErrorRedirect(stateData);
  }
}
