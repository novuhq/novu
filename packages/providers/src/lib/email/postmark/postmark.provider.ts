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
import { Errors, Message, Models, ServerClient, TemplatedMessage } from 'postmark';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { WithPassthrough } from '../../../utils/types';
import { verifyCredentialsWith } from '../../../utils/verify-credentials';

export class PostmarkEmailProvider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.Postmark;
  protected casing = CasingEnum.PASCAL_CASE;
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  private client: ServerClient;

  constructor(
    private config: {
      apiKey: string;
      from: string;
    }
  ) {
    super();
    this.client = new ServerClient(this.config.apiKey);
  }

  async sendMessage(
    options: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const mailData = this.createMailData(options);
    const { body } = this.transform<PostmarkRequestBody, Record<string, unknown>, Message>(
      bridgeProviderData,
      mailData
    );

    const response = isTemplatedMessage(body)
      ? await this.client.sendEmailWithTemplate(toTemplatedMessage(body))
      : await this.client.sendEmail(body);

    return {
      id: response.MessageID,
      date: response.SubmittedAt,
    };
  }

  /** Reads the server the token belongs to: a read-only call that never sends an email. */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    return verifyCredentialsWith(() => this.client.getServer());
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    try {
      const mailData = this.createMailData(options);
      await this.client.sendEmail(mailData);

      return {
        success: true,
        message: 'Integrated successfully!',
        code: CheckIntegrationResponseEnum.SUCCESS,
      };
    } catch (error) {
      if (error instanceof Errors.PostmarkError) {
        return {
          success: false,
          message: error?.message,
          code: mapError(error),
        };
      } else {
        return {
          success: false,
          message: error?.message,
          code: CheckIntegrationResponseEnum.FAILED,
        };
      }
    }
  }

  private createMailData(options: IEmailOptions): Message {
    const mailData: Message = {
      From: options.from || this.config.from,
      To: getFormattedTo(options.to),
      HtmlBody: options.html,
      TextBody: options.html,
      Subject: options.subject,
      Cc: getFormattedTo(options.cc),
      Bcc: getFormattedTo(options.bcc),
      Attachments: options.attachments?.map(
        (attachment) =>
          new Models.Attachment(attachment.name, attachment.file.toString('base64'), attachment.mime, attachment.cid)
      ),
    };

    if (options.replyTo) {
      mailData.ReplyTo = options.replyTo;
    }

    if (options.headers && Object.keys(options.headers).length > 0) {
      mailData.Headers = Object.entries(options.headers).map(([Name, Value]) => ({ Name, Value }));
    }

    return mailData;
  }

  // biome-ignore lint/suspicious/noExplicitAny: Postmark webhook payloads are untyped
  getMessageId(body: any | any[]): string[] {
    if (Array.isArray(body)) {
      return body.map((item) => item.MessageID);
    }

    return [body.MessageID];
  }

  // biome-ignore lint/suspicious/noExplicitAny: Postmark webhook payloads are untyped
  parseEventBody(body: any | any[], identifier: string): IEmailEventBody | undefined {
    if (Array.isArray(body)) {
      body = body.find((item) => item.MessageID === identifier);
    }

    if (!body) {
      return undefined;
    }

    const status = this.getStatus(body.RecordType);

    if (status === undefined) {
      return undefined;
    }

    return {
      status,
      date: new Date().toISOString(),
      externalId: body.MessageID,
      attempts: body.attempt ? parseInt(body.attempt, 10) : 1,
      response: body.response ? body.response : '',
      row: body,
    };
  }

  private getStatus(event: string): EmailEventStatusEnum | undefined {
    switch (event) {
      case 'Open':
        return EmailEventStatusEnum.OPENED;
      case 'Click':
        return EmailEventStatusEnum.CLICKED;
      case 'Delivery':
        return EmailEventStatusEnum.DELIVERED;
      case 'Bounce':
        return EmailEventStatusEnum.BOUNCED;
      case 'SpamComplaint':
        return EmailEventStatusEnum.SPAM;
      case 'SubscriptionChange':
        return EmailEventStatusEnum.UNSUBSCRIBED;
      default:
        return undefined;
    }
  }
}

/**
 * A Postmark-hosted template is selected with `TemplateId` or `TemplateAlias`
 * (usually via `_passthrough.body`). Those must go to `/email/withTemplate`.
 */
type PostmarkRequestBody = Message &
  Partial<Pick<TemplatedMessage, 'TemplateId' | 'TemplateAlias' | 'TemplateModel' | 'InlineCss'>>;

const isTemplatedMessage = (body: PostmarkRequestBody): boolean =>
  body.TemplateId !== undefined || body.TemplateAlias !== undefined;

/**
 * The hosted template supplies the subject and content, so the Novu step's
 * `Subject`, `HtmlBody` and `TextBody` are dropped. `TemplateModel` is required
 * by Postmark, so it defaults to an empty object.
 */
const toTemplatedMessage = (body: PostmarkRequestBody): TemplatedMessage => {
  const { HtmlBody: _html, TextBody: _text, Subject: _subject, TemplateModel, ...rest } = body;

  return { ...rest, TemplateModel: TemplateModel ?? {} };
};

const getFormattedTo = (to: string | string[]): string => {
  if (Array.isArray(to)) return to.join(', ');

  return to;
};

const mapError = (error: Errors.PostmarkError) => {
  if (error instanceof Errors.InvalidAPIKeyError) {
    return CheckIntegrationResponseEnum.BAD_CREDENTIALS;
  } else if (error instanceof Errors.ApiInputError) {
    // https://postmarkapp.com/developer/api/overview#error-codes
    switch (error.code) {
      case 10:
        return CheckIntegrationResponseEnum.BAD_CREDENTIALS;
      case 400:
      case 401:
        return CheckIntegrationResponseEnum.INVALID_EMAIL;
      default:
        return CheckIntegrationResponseEnum.FAILED;
    }
  } else {
    return CheckIntegrationResponseEnum.FAILED;
  }
};
