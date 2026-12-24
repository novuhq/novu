import { PostmarkEmailProvider } from '@novu/providers';
import { ChannelTypeEnum, EmailProviderIdEnum, IConfigurations, ICredentials } from '@novu/shared';
import { BaseEmailHandler } from './base.handler';

export class PostmarkHandler extends BaseEmailHandler {
  constructor() {
    super(EmailProviderIdEnum.Postmark, ChannelTypeEnum.EMAIL);
  }
  buildProvider(credentials: ICredentials & IConfigurations, from?: string) {
    const config: { apiKey: string; from: string; webhookSecret?: string } = {
      from: from as string,
      apiKey: credentials.apiKey as string,
      webhookSecret: credentials.inboundWebhookSigningKey,
    };

    this.provider = new PostmarkEmailProvider(config);
  }
}
