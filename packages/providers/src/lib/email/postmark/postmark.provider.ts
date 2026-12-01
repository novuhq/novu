import { createHmac, timingSafeEqual } from 'node:crypto';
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
import { createProviderHttpClient } from '../../../utils/http';
import { WithPassthrough } from '../../../utils/types';
import { verifyCredentialsWith } from '../../../utils/verify-credentials';

export class PostmarkEmailProvider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.Postmark;
  protected casing = CasingEnum.PASCAL_CASE;
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  private client: ServerClient;
  /** For the webhook calls the SDK can't make: it has no way to pass Postmark's `verify` query parameter. */
  private http = createProviderHttpClient();

  constructor(
    private config: {
      apiKey: string;
      from: string;
      /** The secret Novu asked Postmark to send in a header with every webhook event. */
      webhookSecret?: string;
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

  /**
   * Adds Novu's delivery webhook to the server the token belongs to. Postmark doesn't sign its webhooks, so the
   * webhook carries a secret in a header that verifySignature checks. Run again, it updates Novu's webhook
   * instead of adding a second one. It keeps the secret that webhook already carries, or else the one Novu saved. A
   * first setup derives the secret from the token and the webhook URL rather than picking a random one, so runs that
   * overlap all send and save the same secret whichever order their calls land in.
   */
  async autoConfigureInboundWebhook(configurations: { webhookUrl: string }): Promise<{
    success: boolean;
    message?: string;
    configurations?: {
      inboundWebhookEnabled: boolean;
      inboundWebhookSigningKey: string;
    };
  }> {
    try {
      const { Webhooks: webhooks } = await this.client.getWebhooks({ messageStream: POSTMARK_TRANSACTIONAL_STREAM });
      const existing = webhooks.find((webhook) => webhook.Url === configurations.webhookUrl);
      const existingSecret = existing?.HttpHeaders?.find(
        (header) => header.Name.toLowerCase() === POSTMARK_WEBHOOK_SECRET_HEADER_LOWER && header.Value
      )?.Value;
      // || rather than ??: an empty saved secret is no secret, and reusing it would leave events unchecked.
      const secret =
        existingSecret ||
        this.config.webhookSecret ||
        deriveWebhookSecret(this.config.apiKey, configurations.webhookUrl);
      const request = {
        Url: configurations.webhookUrl,
        HttpHeaders: [{ Name: POSTMARK_WEBHOOK_SECRET_HEADER, Value: secret }],
        Triggers: POSTMARK_WEBHOOK_TRIGGERS,
      };

      /*
       * verify=false skips Postmark's test calls to the URL. They would reach Novu before the secret is saved, and a
       * failed one makes Postmark save nothing. Postmark reads it only from the query string, not the body.
       */
      const options = {
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-Postmark-Server-Token': this.config.apiKey,
        },
        params: { verify: false },
      };
      if (existing) {
        await this.http.put(`${POSTMARK_API_URL}/webhooks/${existing.ID}`, request, options);
      } else {
        await this.http.post(
          `${POSTMARK_API_URL}/webhooks`,
          { ...request, MessageStream: POSTMARK_TRANSACTIONAL_STREAM },
          options
        );
      }

      return {
        success: true,
        message: 'Postmark webhook configured successfully with a secret header Novu verifies',
        configurations: {
          inboundWebhookEnabled: true,
          inboundWebhookSigningKey: secret,
        },
      };
    } catch (error) {
      return {
        success: false,
        message: `Error configuring Postmark webhook: ${getPostmarkErrorMessage(error)}`,
      };
    }
  }

  /**
   * Checks the secret header Novu's webhook carries. Without a stored secret the webhook was added by hand, without
   * one, so there is nothing to check; once one is stored, every event must carry it.
   */
  async verifySignature({
    headers = {},
  }: {
    rawBody: unknown;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
  }): Promise<{ success: boolean; message?: string }> {
    const expected = this.config.webhookSecret;
    if (!expected) {
      return { success: true, message: 'Postmark webhook secret is not configured' };
    }

    const headerName = Object.keys(headers).find((name) => name.toLowerCase() === POSTMARK_WEBHOOK_SECRET_HEADER_LOWER);
    const received = headerName ? headers[headerName] : undefined;
    if (typeof received !== 'string' || !received) {
      return { success: false, message: `${POSTMARK_WEBHOOK_SECRET_HEADER} header is missing` };
    }

    const receivedBuffer = Buffer.from(received);
    const expectedBuffer = Buffer.from(expected);
    const isMatch = receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);

    return isMatch
      ? { success: true, message: 'Postmark webhook secret matches' }
      : { success: false, message: `${POSTMARK_WEBHOOK_SECRET_HEADER} header does not match` };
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

const POSTMARK_API_URL = 'https://api.postmarkapp.com';

/** Postmark's own message where it gave one, since an HTTP error's message only has the status. */
function getPostmarkErrorMessage(error: unknown): string {
  const apiMessage = (error as { response?: { data?: { Message?: unknown } } } | undefined)?.response?.data?.Message;
  if (typeof apiMessage === 'string' && apiMessage) return apiMessage;

  return error instanceof Error ? error.message : 'Unknown error';
}

/** The header Novu's webhook sends its secret in. */
export const POSTMARK_WEBHOOK_SECRET_HEADER = 'X-Novu-Webhook-Secret';
const POSTMARK_WEBHOOK_SECRET_HEADER_LOWER = POSTMARK_WEBHOOK_SECRET_HEADER.toLowerCase();
/** The stream Novu sends through: Postmark's default transactional stream. */
const POSTMARK_TRANSACTIONAL_STREAM = 'outbound';
/** Every event parseEventBody reads; every open, not only the first, as other providers report them. */
const POSTMARK_WEBHOOK_TRIGGERS: Models.WebhookRequestTriggers = {
  Open: { Enabled: true, PostFirstOpenOnly: false },
  Click: { Enabled: true },
  Delivery: { Enabled: true },
  Bounce: { Enabled: true, IncludeContent: false },
  SpamComplaint: { Enabled: true, IncludeContent: false },
  SubscriptionChange: { Enabled: true },
};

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

/**
 * The secret for a first setup. Derived, not random: overlapping runs must agree on it, or Postmark could keep one
 * run's secret while Novu saves another's and every event would then fail the check. The URL names the integration.
 */
function deriveWebhookSecret(apiKey: string, webhookUrl: string): string {
  return createHmac('sha256', apiKey).update(`novu-postmark-webhook:${webhookUrl}`).digest('base64url');
}
