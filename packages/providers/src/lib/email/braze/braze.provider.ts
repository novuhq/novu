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
import { Braze, MessagesSendObject, UsersExportIdsObject, UsersExportIdsResponse } from 'braze-api';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { resolveSafeProviderUrl } from '../../../utils/safe-provider-url';
import { WithPassthrough } from '../../../utils/types';
import { verifyCredentialsWithTestEmail } from '../../../utils/verify-credentials';

const BRAZE_REST_HOSTNAME_PATTERN = /^rest\.[a-z0-9-]+\.braze\.(com|eu)$/;

export class BrazeEmailProvider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.Braze;
  protected casing: CasingEnum = CasingEnum.SNAKE_CASE;
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  private braze: Braze;

  constructor(
    private config: {
      apiKey: string;
      apiURL: string;
      appID: string;
    }
  ) {
    super();
    const apiUrl = resolveSafeProviderUrl(this.config.apiURL, {
      blockedPrefix: 'Braze API URL blocked',
      isHostnameAllowed: (hostname) => BRAZE_REST_HOSTNAME_PATTERN.test(hostname),
      requireHttps: true,
    });

    this.braze = new Braze(apiUrl, this.config.apiKey);
  }

  async sendMessage(
    options: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const maildata = await this.createMailData(options);
    const response = await this.braze.messages.send(this.transform(bridgeProviderData, maildata).body);

    return {
      id: response.dispatch_id,
      date: new Date().toISOString(),
    };
  }
  private async mapToExternalID(options: string[]): Promise<string[]> {
    const externalIds: string[] = [];

    for (const email of options) {
      const exportObject: UsersExportIdsObject = {
        email_address: email,
      };

      const response: UsersExportIdsResponse = await this.braze.users.export.ids(exportObject);
      externalIds.push(...response.users.map((user) => user.external_id));
    }

    return externalIds;
  }

  private async createMailData(options: IEmailOptions): Promise<MessagesSendObject> {
    const messageBody: MessagesSendObject = {
      broadcast: false,
      external_user_ids: await this.mapToExternalID(options.to),
      messages: {
        email: {
          app_id: this.config.appID,
          subject: options.subject,
          from: options.from,
          body: options.html,
          reply_to: options.replyTo || null,
          bcc: options.bcc?.join(','),
          plaintext_body: options.text || null,
          extras: options.payloadDetails || {},
          headers: options.headers && Object.keys(options.headers).length > 0 ? options.headers : {},
          should_inline_css: true,
          attachments: [],
        },
      },
    };

    if (options.attachments && options.attachments.length > 0) {
      messageBody.messages.email.attachments = options.attachments.map((attachment) => {
        return {
          file_name: attachment.name || 'attachment',
          url: `data:${attachment.mime};base64,${attachment.file.toString('base64')}`,
        };
      });
    }

    return messageBody;
  }

  /** There is no read-only call to check the key with, so this sends the test email. */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    return verifyCredentialsWithTestEmail((options) => this.checkIntegration(options));
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    try {
      const testEmailMessage = await this.createMailData(options);

      const response = await this.braze.messages.send(testEmailMessage);

      if (response.message.includes('success')) {
        return {
          success: true,
          message: 'Integrated successfully!',
          code: CheckIntegrationResponseEnum.SUCCESS,
        };
      } else {
        return {
          success: false,
          message: 'Integration failed',
          code: CheckIntegrationResponseEnum.FAILED,
        };
      }
    } catch (error) {
      return {
        success: false,
        message: `Integration check error: ${error.message}`,
        code: CheckIntegrationResponseEnum.FAILED,
      };
    }
  }
}
