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
import nodemailer, { SendMailOptions, Transporter } from 'nodemailer';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { WithPassthrough } from '../../../utils/types';
import { verifyCredentialsWith } from '../../../utils/verify-credentials';
import { classifySmtpVerification } from '../../../utils/verify-smtp-credentials';

const SMTP_TIMEOUT_MS = 30_000;
const SMTP_CONNECT_RETRY_LIMIT = 3;
const SMTP_CONNECT_RETRY_DELAY_MS = 200;

const RETRYABLE_HANDSHAKE_MESSAGES = new Set(['Connection timeout', 'Greeting never received']);

/**
 * Transient SMTP replies Office 365 returns while the session is still opening.
 * 421 includes `4.3.2 Service not active` on AUTH LOGIN.
 * 450, 451, 452, and 454 are the other temporary failures seen before MAIL.
 */
const RETRYABLE_SMTP_RESPONSE_CODES = new Set([421, 450, 451, 452, 454]);

/** Commands that run before MAIL/DATA, so a retry cannot submit the message twice. */
const PRE_MESSAGE_SMTP_COMMAND = /^(CONN|EHLO|HELO|LHLO|STARTTLS|AUTH)(\s|$)/;

interface SmtpConnectError {
  code?: string;
  command?: string;
  syscall?: string;
  message?: string;
  response?: string;
  responseCode?: number;
}

function isRetryableOutlookConnectError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, syscall, message, response, responseCode, command } = error as SmtpConnectError;
  const text = typeof message === 'string' ? message : '';

  if (syscall === 'connect' || text.startsWith('connect ')) {
    return true;
  }

  if (code === 'EDNS' || code === 'ETLS') {
    return true;
  }

  if (isRetryablePreMessageSmtpResponse(responseCode, response, command)) {
    return true;
  }

  return (
    RETRYABLE_HANDSHAKE_MESSAGES.has(text) ||
    text.startsWith('Invalid greeting') ||
    text.startsWith('Error initiating TLS')
  );
}

function isRetryablePreMessageSmtpResponse(
  responseCode: number | undefined,
  response: string | undefined,
  command: string | undefined
): boolean {
  if (typeof command !== 'string' || !PRE_MESSAGE_SMTP_COMMAND.test(command)) {
    return false;
  }

  if (typeof responseCode === 'number' && RETRYABLE_SMTP_RESPONSE_CODES.has(responseCode)) {
    return true;
  }

  if (typeof response !== 'string') {
    return false;
  }

  const leadingCode = Number((response.match(/^(\d{3})(?:\s|-|$)/) || [])[1]);

  return RETRYABLE_SMTP_RESPONSE_CODES.has(leadingCode);
}

export class Outlook365Provider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.Outlook365;
  protected casing: CasingEnum = CasingEnum.CAMEL_CASE;
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  private transports: Transporter;

  constructor(
    private config: {
      from: string;
      senderName: string;
      password: string;
    }
  ) {
    super();
    this.transports = nodemailer.createTransport({
      host: 'smtp.office365.com',
      port: 587,
      requireTLS: true,
      connectionTimeout: SMTP_TIMEOUT_MS,
      greetingTimeout: SMTP_TIMEOUT_MS,
      auth: {
        user: this.config.from,
        pass: this.config.password,
      },
      tls: {
        ciphers: 'SSLv3',
      },
      // Block local file reads / URL fetches from passthrough-supplied mail fields. See NodemailerProvider.
      disableFileAccess: true,
      disableUrlAccess: true,
    });
  }

  async sendMessage(
    options: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const mailData = this.createMailData(options);
    const merged = this.transform(bridgeProviderData, mailData);
    const info = await this.sendMailWithConnectRetry(merged.body);

    return {
      id: info?.messageId,
      date: new Date().toISOString(),
    };
  }

  /** Connects and logs in to Office 365 without sending an email. */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    return verifyCredentialsWith(() => this.withConnectRetry(() => this.transports.verify()), classifySmtpVerification);
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    try {
      const mailData = this.createMailData(options);
      await this.sendMailWithConnectRetry(mailData);

      return {
        success: true,
        message: 'Integrated successfully!',
        code: CheckIntegrationResponseEnum.SUCCESS,
      };
    } catch (error) {
      return {
        success: false,
        message: error?.message,
        code: CheckIntegrationResponseEnum.FAILED,
      };
    }
  }

  private async sendMailWithConnectRetry(mailData: SendMailOptions) {
    return this.withConnectRetry(() => this.transports.sendMail(mailData));
  }

  /** Retries `operation` while Office 365 is still opening the session (see `isRetryableOutlookConnectError`). */
  private async withConnectRetry<T>(operation: () => Promise<T>): Promise<T> {
    const lastAttemptIndex = SMTP_CONNECT_RETRY_LIMIT - 1;

    for (let attempt = 0; attempt < SMTP_CONNECT_RETRY_LIMIT; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        if (!isRetryableOutlookConnectError(error) || attempt === lastAttemptIndex) {
          throw error;
        }

        await wait(SMTP_CONNECT_RETRY_DELAY_MS * 2 ** attempt);
      }
    }

    throw new Error('Outlook365 SMTP connect retry failed');
  }

  private createMailData(options: IEmailOptions): SendMailOptions {
    const sendMailOptions: SendMailOptions = {
      from: {
        address: options.from || this.config.from,
        name: options.senderName || this.config.senderName,
      },
      to: options.to,
      subject: options.subject,
      html: options.html,
      text: options.text,
      ...(options.cc?.length ? { cc: options.cc } : {}),
      ...(options.bcc?.length ? { bcc: options.bcc } : {}),
      ...(options.alternatives?.length ? { alternatives: options.alternatives } : {}),
      attachments: options.attachments?.map((attachment) => ({
        filename: attachment.name,
        content: attachment.file,
        contentType: attachment.mime,
        cid: attachment.cid,
        contentDisposition:
          (attachment.disposition as 'inline' | 'attachment') ?? (attachment.cid ? 'inline' : undefined),
      })),
    };

    if (options.replyTo) {
      sendMailOptions.replyTo = options.replyTo;
    }

    if (options.headers && Object.keys(options.headers).length > 0) {
      sendMailOptions.headers = options.headers;
    }

    return sendMailOptions;
  }
}

async function wait(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}
