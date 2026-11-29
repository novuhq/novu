import { EmailProviderIdEnum } from '@novu/shared';
import {
  ChannelTypeEnum,
  CheckIntegrationResponseEnum,
  EmailEventStatusEnum,
  ICheckIntegrationResponse,
  IEmailEventBody,
  IEmailOptions,
  IEmailProvider,
  ISendMessageSuccessResponse,
  IVerifyCredentialsResponse,
} from '@novu/stateless';
import { Client, type SendEmailV3_1 } from 'node-mailjet';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { WithPassthrough } from '../../../utils/types';
import { verifyCredentialsWith } from '../../../utils/verify-credentials';

const MAILJET_API_VERSION = 'v3.1';

export class MailjetEmailProvider extends BaseProvider implements IEmailProvider {
  protected casing: CasingEnum = CasingEnum.PASCAL_CASE;
  id = EmailProviderIdEnum.Mailjet;
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;

  protected override keyCaseObject: Record<string, string> = {
    contentId: 'ContentID',
    htmlPart: 'HTMLPart',
    templateId: 'TemplateID',
    customId: 'CustomID',
    urlTags: 'URLTags',
  };

  private mailjetClient: Client;
  constructor(
    private config: {
      apiKey: string;
      apiSecret: string;
      from: string;
      senderName: string;
    }
  ) {
    super();
    this.mailjetClient = new Client({
      apiKey: config.apiKey,
      apiSecret: config.apiSecret,
    });
  }

  async sendMessage(
    emailOptions: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const response = await this.mailjetClient
      .post('send', {
        version: MAILJET_API_VERSION,
      })
      .request<SendEmailV3_1.Response>({
        ...this.createMailData(emailOptions, bridgeProviderData),
      });

    const { body, response: clientResponse } = response;

    return {
      id: clientResponse.headers['x-mj-request-guid'],
      date: new Date().toISOString(),
    };
  }

  /** Reads the account's user: a read-only call that never sends an email. */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    return verifyCredentialsWith(() => this.mailjetClient.get('user', { version: 'v3' }).request());
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    const send = this.mailjetClient.post('send', {
      version: MAILJET_API_VERSION,
    });
    const requestObject = this.createMailData(options);
    try {
      await send.request(requestObject);

      return {
        success: true,
        message: 'Integrated successfully!',
        code: CheckIntegrationResponseEnum.SUCCESS,
      };
    } catch (error) {
      return {
        success: false,
        message: error.message,
        code: CheckIntegrationResponseEnum.BAD_CREDENTIALS,
      };
    }
  }

  private createMailData(
    options: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): SendEmailV3_1.Body {
    const message: SendEmailV3_1.Message = this.transform<SendEmailV3_1.Message>(bridgeProviderData, {
      From: {
        Email: options.from || this.config.from,
        Name: options.senderName || this.config.senderName,
      },
      To: options.to.map((email) => ({
        Email: email,
      })) as SendEmailV3_1.EmailAddressTo[],
      Cc: options.cc?.map((ccItem) => ({ Email: ccItem })),
      Bcc: options.bcc?.map((ccItem) => ({ Email: ccItem })),
      Subject: options.subject,
      TextPart: options.text,
      HTMLPart: options.html,
      Attachments: options.attachments
        ?.filter((attachment) => !attachment.cid)
        ?.map((attachment) => ({
          ContentType: attachment.mime,
          Filename: attachment.name,
          Base64Content: attachment.file.toString('base64'),
        })),
      InlinedAttachments: options.attachments
        ?.filter((attachment) => attachment.cid)
        ?.map((attachment) => ({
          ContentType: attachment.mime,
          Filename: attachment.name,
          Base64Content: attachment.file.toString('base64'),
          ContentID: attachment.cid,
        })),
      ...(options.headers && Object.keys(options.headers).length > 0 && { Headers: options.headers }),
    }).body;

    if (options.replyTo) {
      message.ReplyTo.Email = options.replyTo;
    }

    return {
      Messages: [message],
    };
  }

  // biome-ignore lint/suspicious/noExplicitAny: pre-existing; mirrors the untyped provider webhook body contract
  getMessageId(body: any | any[]): string[] {
    if (Array.isArray(body)) {
      return body.map((item) => item.MessageID);
    }

    return [body.MessageID];
  }

  // biome-ignore lint/suspicious/noExplicitAny: pre-existing; mirrors the untyped provider webhook body contract
  parseEventBody(body: any | any[], identifier: string): IEmailEventBody | undefined {
    if (Array.isArray(body)) {
      body = body.find((item) => item.MessageID === identifier);
    }

    if (!body) {
      return undefined;
    }

    const status = this.getStatus(body.event);

    if (status === undefined) {
      return undefined;
    }

    return {
      status,
      date: new Date().toISOString(),
      externalId: body.MessageID,
      attempts: body.attempt ? parseInt(body.attempt, 10) : 1,
      response: body.response ?? '',
      row: body,
    };
  }

  private getStatus(event: string): EmailEventStatusEnum | undefined {
    switch (event) {
      case 'open':
        return EmailEventStatusEnum.OPENED;
      case 'bounce':
        return EmailEventStatusEnum.BOUNCED;
      case 'click':
        return EmailEventStatusEnum.CLICKED;
      case 'sent':
        return EmailEventStatusEnum.SENT;
      case 'blocked':
        return EmailEventStatusEnum.BLOCKED;
      case 'spam':
        return EmailEventStatusEnum.SPAM;
      case 'unsub':
        return EmailEventStatusEnum.UNSUBSCRIBED;
      default:
        return undefined;
    }
  }
}
