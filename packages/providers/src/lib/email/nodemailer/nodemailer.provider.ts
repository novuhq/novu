import { EmailProviderIdEnum } from '@novu/shared';
import { resolveSafeSmtpPinnedTarget, SmtpOutboundTlsOptions } from '@novu/shared/utils/validate-smtp-outbound-target';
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
import DKIM from 'nodemailer/lib/dkim';
import SMTPTransport from 'nodemailer/lib/smtp-transport';
import { ConnectionOptions } from 'tls';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { WithPassthrough } from '../../../utils/types';
import { verifyCredentialsWith } from '../../../utils/verify-credentials';
import { classifySmtpVerification } from '../../../utils/verify-smtp-credentials';

interface INodemailerConfig {
  from: string;
  host: string;
  port: number;
  secure?: boolean;
  user?: string;
  password?: string;
  dkim?: DKIM.SingleKeyOptions;
  ignoreTls?: boolean;
  requireTls?: boolean;
  tlsOptions?: ConnectionOptions;
  senderName?: string;
}

export class NodemailerProvider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.CustomSMTP; // nodemailer
  protected casing: CasingEnum = CasingEnum.CAMEL_CASE;

  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;

  constructor(private config: INodemailerConfig) {
    super();
  }

  private getTlsConfig(servername: string): ConnectionOptions {
    return {
      ...(this.getTlsOptions() ?? {}),
      servername,
    };
  }

  private buildTransportOptions(connectionHost: string, port: number, tlsServername: string): SMTPTransport.Options {
    let { dkim } = this.config;

    if (!dkim?.domainName || !dkim?.privateKey || !dkim?.keySelector) {
      dkim = undefined;
    }

    const authEnabled = this.config.user && this.config.password;
    const tls = this.getTlsConfig(tlsServername);

    return {
      name: tlsServername,
      host: connectionHost,
      port,
      secure: this.config.secure,
      connectionTimeout: 10000,
      socketTimeout: 10000,
      /**
       * Prevent nodemailer from reading local files (`attachments[].path`,
       * `html.path`, ...) or fetching URLs (`attachments[].href`, ...) when those
       * fields are supplied through trigger `overrides._passthrough`. Without these
       * flags a caller with an environment API key could exfiltrate worker-local
       * files or perform SSRF via the outbound email. Attachments Novu builds use
       * in-memory `content`, so this does not affect legitimate sends.
       */
      disableFileAccess: true,
      disableUrlAccess: true,
      auth: authEnabled
        ? {
            user: this.config.user,
            pass: this.config.password,
          }
        : undefined,
      dkim,
      ignoreTLS: this.config.ignoreTls,
      requireTLS: this.config.requireTls,
      tls,
    };
  }

  private getSmtpTlsOptions(): SmtpOutboundTlsOptions {
    return {
      secure: this.config.secure,
      requireTls: this.config.requireTls,
      ignoreTls: this.config.ignoreTls,
    };
  }

  private async withPinnedTransport<T>(operation: (transport: Transporter) => Promise<T>): Promise<T> {
    const pinned = await resolveSafeSmtpPinnedTarget(this.config.host, this.config.port, this.getSmtpTlsOptions());
    const transport = nodemailer.createTransport(
      this.buildTransportOptions(pinned.address, pinned.port, pinned.hostname)
    );

    try {
      return await operation(transport);
    } finally {
      transport.close();
    }
  }

  getTlsOptions(): ConnectionOptions | undefined {
    /**
     * Only render TLS options if secure is enabled to true.
     * Reference: https://nodemailer.com/smtp/#tls-options
     *
     */
    if (this.config.secure && !!this.config.tlsOptions) {
      this.validateTlsOptions();

      return this.config.tlsOptions;
    }

    return undefined;
  }

  validateTlsOptions(): void {
    try {
      JSON.parse(JSON.stringify(this.config.tlsOptions));
    } catch {
      throw new Error('TLS options is not a valid JSON. Check again the value set for NODEMAILER_TLS_OPTIONS');
    }
  }

  async sendMessage(
    options: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const mailData = this.createMailData(options);
    const merged = this.transform(bridgeProviderData, mailData);
    const info = await this.withPinnedTransport((transport) => transport.sendMail(merged.body));

    return {
      id: info?.messageId,
      date: new Date().toISOString(),
    };
  }

  /** Connects and logs in to the SMTP server without sending an email. */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    return verifyCredentialsWith(
      () => this.withPinnedTransport((transport) => transport.verify()),
      classifySmtpVerification
    );
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    try {
      const mailData = this.createMailData(options);
      await this.withPinnedTransport((transport) => transport.sendMail(mailData));

      return {
        success: true,
        message: 'Integrated successfully!',
        code: CheckIntegrationResponseEnum.SUCCESS,
      };
    } catch (error) {
      return {
        success: false,
        message: error?.message,
        // nodemailer does not provide a way to distinguish errors
        code: CheckIntegrationResponseEnum.FAILED,
      };
    }
  }

  private createMailData(options: IEmailOptions): SendMailOptions {
    const sendMailOptions: SendMailOptions = {
      from: {
        address: options.from || this.config.from,
        name: options.senderName || this.config.senderName || '',
      },
      to: resolveNodemailerTo(options),
      subject: options.subject,
      html: options.html,
      text: options.text,
      ...(options.alternatives?.length ? { alternatives: options.alternatives } : {}),
      cc: options.cc,
      attachments: options.attachments?.map((attachment) => ({
        filename: attachment?.name,
        content: attachment.file,
        contentType: attachment.mime,
        cid: attachment.cid,
        contentDisposition:
          (attachment.disposition as 'inline' | 'attachment') ?? (attachment.cid ? 'inline' : undefined),
      })),
      bcc: options.bcc,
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

const UNDISCLOSED_RECIPIENTS = 'undisclosed-recipients:;';

function resolveNodemailerTo(options: Pick<IEmailOptions, 'to' | 'cc' | 'bcc'>): string | string[] {
  if (options.to.length > 0) {
    return options.to;
  }

  const hasCcOrBcc = Boolean(options.cc?.length) || Boolean(options.bcc?.length);

  if (!hasCcOrBcc) {
    return options.to;
  }

  return UNDISCLOSED_RECIPIENTS;
}
