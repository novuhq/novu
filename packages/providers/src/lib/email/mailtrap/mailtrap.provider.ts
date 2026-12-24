import { EmailProviderIdEnum } from '@novu/shared';
import {
  ChannelTypeEnum,
  CheckIntegrationResponseEnum,
  ICheckIntegrationResponse,
  IEmailOptions,
  IEmailProvider,
  ISendMessageSuccessResponse,
  IVerifyCredentialsResponse,
} from '@novu/stateless';
import { Address, Attachment, Mail, MailtrapClient } from 'mailtrap';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { WithPassthrough } from '../../../utils/types';
import { verifyCredentialsWithTestEmail } from '../../../utils/verify-credentials';

export class MailtrapEmailProvider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.Mailtrap;
  protected casing: CasingEnum = CasingEnum.SNAKE_CASE;
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  private readonly mailtrapClient: MailtrapClient;

  constructor(
    private config: {
      apiKey: string;
      from: string;
    }
  ) {
    super();
    this.mailtrapClient = new MailtrapClient({
      token: config.apiKey,
    });
  }

  /** There is no read-only call to check the key with, so this sends the test email. */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    return verifyCredentialsWithTestEmail((options) => this.checkIntegration(options));
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    try {
      const result = await this.sendWithMailtrap(options);

      return {
        success: result.success,
        message: 'Integrated successfully!',
        code: CheckIntegrationResponseEnum.SUCCESS,
      };
    } catch (error) {
      return {
        success: false,
        message: error?.message || 'Integration check failed.',
        code: CheckIntegrationResponseEnum.FAILED,
      };
    }
  }

  async sendMessage(
    options: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const response = await this.sendWithMailtrap(options, bridgeProviderData);

    return {
      id: response.message_ids[0],
      date: new Date().toISOString(),
    };
  }

  private sendWithMailtrap(options: IEmailOptions, bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}) {
    return this.mailtrapClient.send(
      this.transform<Mail>(bridgeProviderData, {
        to: options.to.map(this.mapAddress),
        from: this.mapAddress(options.from || this.config.from),
        subject: options.subject,
        text: options.text,
        html: options.html,
        bcc: options.bcc?.map(this.mapAddress),
        cc: options.cc?.map(this.mapAddress),
        reply_to: options.replyTo ? this.mapAddress(options.replyTo) : undefined,
        headers: options.headers,
        attachments: options.attachments?.map((attachment) => ({
          filename: attachment.name,
          content: attachment.file,
          type: attachment.mime,
          disposition: (attachment.disposition as 'inline' | 'attachment') ?? (attachment.cid ? 'inline' : undefined),
          content_id: attachment.cid,
        })),
      }).body
    );
  }

  private mapAddress(email: string): Address {
    return { email };
  }
}
