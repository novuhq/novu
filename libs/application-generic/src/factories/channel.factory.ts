import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ChatFactory } from './chat/chat.factory';
import { IChatHandler } from './chat/interfaces';
import { IMailHandler } from './mail/interfaces';
import { MailFactory } from './mail/mail.factory';
import { IPushHandler } from './push/interfaces';
import { PushFactory } from './push/push.factory';
import { FactoryIntegration } from './shared/aws-auth';
import { ISmsHandler } from './sms/interfaces';
import { SmsFactory } from './sms/sms.factory';
import { IToolHandler } from './tool/interfaces';
import { ToolFactory } from './tool/tool.factory';

export type ChannelHandler = IMailHandler | ISmsHandler | IChatHandler | IPushHandler | IToolHandler;

export interface IChannelHandlerOptions {
  from?: string;
  /** SES and SNS on an IAM role: ask AWS for a new role session, for checking credentials. */
  isFreshRoleSession?: boolean;
}

export interface IChannelFactory {
  getHandler(
    integration: FactoryIntegration,
    channelType: 'email' | 'sms' | 'chat' | 'push' | 'tool',
    options?: IChannelHandlerOptions
  ): ChannelHandler;
}

@Injectable()
export class ChannelFactory implements IChannelFactory {
  private readonly mailFactory: MailFactory;
  private readonly smsFactory: SmsFactory;
  private readonly chatFactory: ChatFactory;
  private readonly pushFactory: PushFactory;
  private readonly toolFactory: ToolFactory;

  constructor() {
    this.mailFactory = new MailFactory();
    this.smsFactory = new SmsFactory();
    this.chatFactory = new ChatFactory();
    this.pushFactory = new PushFactory();
    this.toolFactory = new ToolFactory();
  }

  // Each getHandler call creates a new provider instance
  getHandler(
    integration: FactoryIntegration,
    channelType: 'email' | 'sms' | 'chat' | 'push' | 'tool',
    options: IChannelHandlerOptions = {}
  ): ChannelHandler {
    let handler: ChannelHandler | null = null;

    switch (channelType) {
      case 'email': {
        handler = this.mailFactory.getHandler(integration, options.from, {
          isFreshRoleSession: options.isFreshRoleSession,
        });
        break;
      }
      case 'sms': {
        handler = this.smsFactory.getHandler(integration, { isFreshRoleSession: options.isFreshRoleSession });
        break;
      }
      case 'chat': {
        handler = this.chatFactory.getHandler(integration);
        break;
      }
      case 'push': {
        handler = this.pushFactory.getHandler(integration);
        break;
      }
      case 'tool': {
        handler = this.toolFactory.getHandler(integration);
        break;
      }
      default: {
        const exhaustiveCheck: never = channelType;
        throw new BadRequestException(`Channel type '${exhaustiveCheck}' is not supported`);
      }
    }

    if (!handler) {
      throw new NotFoundException(
        `Handler for integration provider '${integration.providerId}' in channel '${channelType}' was not found`
      );
    }

    return handler;
  }
}
