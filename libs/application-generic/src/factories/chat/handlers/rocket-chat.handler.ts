import { RocketChatProvider } from '@novu/providers';
import { ChatProviderIdEnum, ICredentials } from '@novu/shared';
import { ChannelTypeEnum } from '@novu/stateless';
import { BaseChatHandler } from './base.handler';

export class RocketChatHandler extends BaseChatHandler {
  constructor() {
    super(ChatProviderIdEnum.RocketChat, ChannelTypeEnum.CHAT);
  }

  buildProvider(credentials: ICredentials) {
    const config: { token: string; user: string; baseUrl?: string } = {
      token: credentials.token as string,
      user: credentials.user as string,
      baseUrl: credentials.baseUrl,
    };
    this.provider = new RocketChatProvider(config);
  }
}
