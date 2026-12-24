import { BrevoEmailProvider } from '@novu/providers';
import { ChannelTypeEnum, EmailProviderIdEnum, IConfigurations, ICredentials } from '@novu/shared';
import { BaseEmailHandler } from './base.handler';

export class SendinblueHandler extends BaseEmailHandler {
  constructor() {
    super(EmailProviderIdEnum.Sendinblue, ChannelTypeEnum.EMAIL);
  }
  buildProvider(credentials: ICredentials & IConfigurations, from?: string) {
    this.provider = new BrevoEmailProvider({
      apiKey: credentials.apiKey as string,
      from: from as string,
      senderName: credentials.senderName as string,
      webhookSecret: credentials.inboundWebhookSigningKey,
    });
  }
}
