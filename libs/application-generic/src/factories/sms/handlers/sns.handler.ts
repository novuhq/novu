import { SNSSmsProvider } from '@novu/providers';
import { ChannelTypeEnum, ICredentials, SmsProviderIdEnum } from '@novu/shared';
import { HandlerContext, toAwsAuthConfig } from '../../shared/aws-auth';
import { BaseSmsHandler } from './base.handler';

export class SnsHandler extends BaseSmsHandler {
  constructor() {
    super(SmsProviderIdEnum.SNS, ChannelTypeEnum.SMS);
  }
  buildProvider(credentials: ICredentials, context?: HandlerContext) {
    this.provider = new SNSSmsProvider({
      ...toAwsAuthConfig(credentials, context),
      region: credentials.region,
    });
  }
}
