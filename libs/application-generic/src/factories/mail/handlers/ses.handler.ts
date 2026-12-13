import { SESConfig, SESEmailProvider } from '@novu/providers';
import { ChannelTypeEnum, EmailProviderIdEnum, IConfigurations, ICredentials } from '@novu/shared';
import { HandlerContext, toAwsAuthConfig } from '../../shared/aws-auth';
import { BaseEmailHandler } from './base.handler';

export class SESHandler extends BaseEmailHandler {
  constructor() {
    super(EmailProviderIdEnum.SES, ChannelTypeEnum.EMAIL);
  }

  buildProvider(credentials: ICredentials & IConfigurations, from?: string, context?: HandlerContext) {
    const config: SESConfig = {
      region: credentials.region as string,
      ...toAwsAuthConfig(credentials, context),
      senderName: credentials.senderName ?? 'no-reply',
      from: from as string,
      configurationSetName: credentials.configurationSetName,
    };

    this.provider = new SESEmailProvider(config);
  }
}
