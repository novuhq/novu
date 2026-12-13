import { ChannelTypeEnum, IConfigurations, ICredentials, IEmailOptions } from '@novu/shared';
import { ICheckIntegrationResponse, IEmailProvider, ISendMessageSuccessResponse } from '@novu/stateless';
import { FactoryIntegration, HandlerContext } from '../../shared/aws-auth';
import { IHandler } from '../../shared/interfaces';

export interface IMailHandler extends IHandler {
  canHandle(providerId: string, channelType: ChannelTypeEnum);

  buildProvider(credentials: ICredentials & IConfigurations, from?: string, context?: HandlerContext);

  send(mailData: IEmailOptions): Promise<ISendMessageSuccessResponse>;

  getProvider(): IEmailProvider;

  check(): Promise<ICheckIntegrationResponse>;
}

export interface IMailFactory {
  getHandler(integration: FactoryIntegration, from?: string, context?: HandlerContext): IMailHandler | null;
}
