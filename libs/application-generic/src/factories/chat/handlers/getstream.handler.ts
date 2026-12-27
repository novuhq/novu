import { GetstreamChatProvider } from '@novu/providers';

import { ChatProviderIdEnum, ICredentials } from '@novu/shared';
import { ChannelTypeEnum } from '@novu/stateless';
import { BaseChatHandler } from './base.handler';

export class GetstreamChatHandler extends BaseChatHandler {
  constructor() {
    super(ChatProviderIdEnum.GetStream, ChannelTypeEnum.CHAT);
  }

  buildProvider(credentials: ICredentials) {
    const config: {
      apiKey: string;
      baseUrl?: string;
    } = {
      apiKey: credentials.apiKey as string,
      baseUrl: credentials.baseUrl,
    };
    this.provider = new GetstreamChatProvider(config);
  }
}
