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
} from '@novu/stateless';
import { AxiosInstance, AxiosRequestConfig } from 'axios';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { createProviderHttpClient } from '../../../utils/http';
import { WithPassthrough } from '../../../utils/types';

export class BrevoEmailProvider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.Sendinblue; // brevo changed name from sendinblue.
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  protected casing: CasingEnum = CasingEnum.CAMEL_CASE;
  private axiosInstance: AxiosInstance;
  public readonly BASE_URL = 'https://api.brevo.com/v3';

  constructor(
    private config: {
      apiKey: string;
      from: string;
      senderName: string;
      /** The bearer token Novu asked Brevo to send in the Authorization header with every webhook event. */
      webhookSecret?: string;
    }
  ) {
    super();
    this.axiosInstance = createProviderHttpClient({
      baseURL: this.BASE_URL,
    });
  }

  async sendMessage(
    options: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    // Key order is the order Brevo receives them in; unset fields drop out of the JSON.
    const email = {
      sender: {
        email: options.from || this.config.from,
        name: options.senderName || this.config.senderName,
      },
      templateId: options.customData?.templateId,
      params: options.customData?.templateParams,
      to: getFormattedTo(options.to),
      subject: options.subject,
      htmlContent: options.html,
      textContent: options.text,
      attachment: options.attachments?.map((attachment) => ({
        name: attachment?.name,
        content: attachment?.file.toString('base64'),
      })),
      ...(options.headers && Object.keys(options.headers).length ? { headers: options.headers } : {}),
      ...(options.cc?.length ? { cc: options.cc.map((ccItem) => ({ email: ccItem })) } : {}),
      ...(options.bcc?.length ? { bcc: options.bcc.map((bccItem) => ({ email: bccItem })) } : {}),
      ...(options.replyTo ? { replyTo: { email: options.replyTo } } : {}),
    };

    const transformedData = this.transform(bridgeProviderData, email);

    const emailOptions: AxiosRequestConfig = {
      url: '/smtp/email',
      method: 'POST',
      headers: {
        'api-key': this.config.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        ...transformedData.headers,
      },
      data: JSON.stringify(transformedData.body),
    };

    const response = await this.axiosInstance.request<{ messageId: string }>(emailOptions);

    return {
      id: response?.data.messageId,
      date: new Date().toISOString(),
    };
  }

  getMessageId(body: BrevoWebhookEvent | BrevoWebhookEvent[]): string[] {
    if (Array.isArray(body)) {
      return body.map((item) => item['message-id'] as string);
    }

    return [body['message-id'] as string];
  }

  parseEventBody(
    body: BrevoWebhookEvent | BrevoWebhookEvent[] | undefined,
    identifier: string
  ): IEmailEventBody | undefined {
    const event = Array.isArray(body) ? body.find((item) => item['message-id'] === identifier) : body;

    if (!event || typeof event.event !== 'string') {
      return undefined;
    }

    const status = this.getStatus(event.event);

    if (status === undefined) {
      return undefined;
    }

    return {
      status,
      date: getEventDate(event),
      externalId: event.id === undefined ? undefined : String(event.id),
      row: JSON.stringify(event),
    };
  }

  /**
   * Brevo names events in camelCase when a webhook is set up (`hardBounce`) and in snake_case in the events it sends
   * (`hard_bounce`), so both are read.
   */
  private getStatus(event: string): EmailEventStatusEnum | undefined {
    switch (event) {
      case 'opened':
      case 'uniqueOpened':
      case 'unique_opened':
      case 'proxy_open':
      case 'unique_proxy_open':
        return EmailEventStatusEnum.OPENED;
      case 'request':
      case 'delivered':
      case 'complaint':
        return EmailEventStatusEnum.DELIVERED;
      case 'hardBounce':
      case 'hard_bounce':
      case 'softBounce':
      case 'soft_bounce':
      case 'blocked':
      case 'unsubscribed':
        return EmailEventStatusEnum.BOUNCED;
      case 'click':
        return EmailEventStatusEnum.CLICKED;
      case 'invalid_email':
      case 'error':
        return EmailEventStatusEnum.DROPPED;
      default:
        return undefined;
    }
  }

  /**
   * Adds Novu's delivery webhook to the Brevo account with the API key. Brevo doesn't sign its webhooks, so the
   * webhook carries a random bearer token that verifySignature checks. Run again, it updates Novu's webhook instead of
   * adding a second one, and keeps the token that webhook already carries, or else the one Novu saved, so overlapping
   * runs all save the same token. A first setup derives the token from the API key and webhook URL, so runs that
   * overlap before either has saved one still agree on it, whichever save lands last.
   */
  async autoConfigureInboundWebhook(configurations: { webhookUrl: string }): Promise<{
    success: boolean;
    message?: string;
    configurations?: {
      inboundWebhookEnabled: boolean;
      inboundWebhookSigningKey: string;
    };
  }> {
    const headers = {
      'api-key': this.config.apiKey,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };

    try {
      const { data } = await this.axiosInstance.get<{ webhooks?: BrevoWebhook[] }>('/webhooks', {
        headers,
        params: { type: 'transactional' },
      });
      const existing = (data?.webhooks ?? []).find((webhook) => webhook.url === configurations.webhookUrl);
      const existingToken = existing?.auth?.type === 'bearer' ? existing.auth.token : undefined;
      // || rather than ??: an empty saved token is no token, and reusing it would leave events unchecked.
      const token =
        existingToken || this.config.webhookSecret || deriveWebhookToken(this.config.apiKey, configurations.webhookUrl);
      const request = {
        url: configurations.webhookUrl,
        description: BREVO_WEBHOOK_DESCRIPTION,
        events: BREVO_WEBHOOK_EVENTS,
        auth: { type: 'bearer', token },
      };

      if (existing) {
        await this.axiosInstance.put(`/webhooks/${existing.id}`, request, { headers });
      } else {
        await this.axiosInstance.post('/webhooks', { ...request, type: 'transactional' }, { headers });
      }

      return {
        success: true,
        message: 'Brevo webhook configured successfully with a bearer token Novu verifies',
        configurations: {
          inboundWebhookEnabled: true,
          inboundWebhookSigningKey: token,
        },
      };
    } catch (error) {
      return {
        success: false,
        message: `Error configuring Brevo webhook: ${getBrevoErrorMessage(error)}`,
      };
    }
  }

  /**
   * Checks the bearer token Novu's webhook carries. Without a stored token the webhook was added by hand, without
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
      return { success: true, message: 'Brevo webhook token is not configured' };
    }

    const headerName = Object.keys(headers).find((name) => name.toLowerCase() === 'authorization');
    const value = headerName ? headers[headerName] : undefined;
    const received = typeof value === 'string' ? readBearerToken(value) : undefined;
    if (!received) {
      return { success: false, message: 'Authorization bearer token is missing' };
    }

    const receivedBuffer = Buffer.from(received);
    const expectedBuffer = Buffer.from(expected);
    const isMatch = receivedBuffer.length === expectedBuffer.length && timingSafeEqual(receivedBuffer, expectedBuffer);

    return isMatch
      ? { success: true, message: 'Brevo webhook token matches' }
      : { success: false, message: 'Authorization bearer token does not match' };
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    return {
      success: true,
      message: 'Integrated successfully!',
      code: CheckIntegrationResponseEnum.SUCCESS,
    };
  }
}

function getFormattedTo(to: string | string[]): { email: string }[] {
  if (typeof to === 'string') {
    return [{ email: to }];
  }

  return to.map((email: string) => ({ email }));
}

/** The fields Novu reads from a transactional webhook event; Brevo sends more. */
type BrevoWebhookEvent = {
  event?: string;
  'message-id'?: string;
  id?: number | string;
  date?: string;
  ts_epoch?: number;
  ts_event?: number;
  [field: string]: unknown;
};

type BrevoWebhook = {
  id: number;
  url: string;
  auth?: { type?: string; token?: string };
};

const BREVO_WEBHOOK_DESCRIPTION = 'Novu delivery tracking';
/** Every transactional event parseEventBody reads. */
const BREVO_WEBHOOK_EVENTS = [
  'request',
  'delivered',
  'hardBounce',
  'softBounce',
  'blocked',
  'invalid',
  'unsubscribed',
  'opened',
  'uniqueOpened',
  'click',
];

/**
 * When the event happened. `date` is in the account's time zone with no offset, so the UTC timestamps come first:
 * `ts_epoch` in milliseconds, then `ts_event` in seconds.
 */
function getEventDate(body: { date?: unknown; ts_epoch?: unknown; ts_event?: unknown }): string {
  if (typeof body.ts_epoch === 'number') return new Date(body.ts_epoch).toISOString();
  if (typeof body.ts_event === 'number') return new Date(body.ts_event * 1000).toISOString();

  const parsed = typeof body.date === 'string' ? new Date(body.date) : undefined;

  return parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : new Date().toISOString();
}

/**
 * A first setup's webhook token: an HMAC of the webhook URL keyed by the API key. Every run for the same integration
 * and key gets the same token, and it can't be worked out without the key, which only Novu and the account hold.
 */
function deriveWebhookToken(apiKey: string, webhookUrl: string): string {
  return createHmac('sha256', apiKey).update(`novu-brevo-webhook:${webhookUrl}`).digest('base64url');
}

/** The token of a `Bearer <token>` header. Parsed without a regex: the header comes from whoever calls the URL. */
function readBearerToken(header: string): string | undefined {
  const trimmed = header.trim();
  const scheme = 'bearer ';
  if (trimmed.slice(0, scheme.length).toLowerCase() !== scheme) return undefined;

  return trimmed.slice(scheme.length).trim() || undefined;
}

/** Brevo's own message where it gave one, since an HTTP error's message only has the status. */
function getBrevoErrorMessage(error: unknown): string {
  const apiMessage = (error as { response?: { data?: { message?: unknown } } } | undefined)?.response?.data?.message;
  if (typeof apiMessage === 'string' && apiMessage) return apiMessage;

  return error instanceof Error ? error.message : 'Unknown error';
}
