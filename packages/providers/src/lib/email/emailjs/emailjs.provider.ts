import { isIP } from 'node:net';
import { EmailProviderIdEnum } from '@novu/shared';
import { resolveSafeSmtpPinnedTarget } from '@novu/shared/utils/validate-smtp-outbound-target';
import {
  ChannelTypeEnum,
  CheckIntegrationResponseEnum,
  ICheckIntegrationResponse,
  IEmailOptions,
  IEmailProvider,
  ISendMessageSuccessResponse,
} from '@novu/stateless';
// biome-ignore lint/suspicious/noTsIgnore: @ts-expect-error breaks the ESM build (TS2578) because emailjs only errors under CJS module resolution
// @ts-ignore CJS importing an ESM module, this fails only during the CJS build
import type { Message, MessageAttachment, SMTPClient } from 'emailjs';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { IEmailJsConfig } from './emailjs.config';

/** The defaults emailjs applies itself when no port is configured. */
const DEFAULT_SMTP_PORT = 25;
const DEFAULT_SMTP_SSL_PORT = 465;

/**
 * emailjs opens `attachment.path` with `fs.open` and pipes `attachment.stream`.
 * `attachment` is merged with tenant-controlled `_passthrough.body`, so a caller
 * could otherwise make the worker read a local file (e.g. `/etc/passwd`) and
 * email it out. Novu only ever builds in-memory `data` attachments, so drop
 * `path` / `stream` everywhere, including nested `related` / `alternative`.
 */
function stripLocalAttachmentSources(value: unknown): MessageAttachment[] | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  const list = Array.isArray(value) ? value : [value];

  return list.filter(isPlainRecord).map((attachment) => sanitizeAttachment(attachment, 0));
}

function sanitizeAttachment(attachment: Record<string, unknown>, depth: number): MessageAttachment {
  const { path: _path, stream: _stream, related, alternative, ...rest } = attachment;
  const sanitized: Record<string, unknown> = { ...rest };

  if (depth < 5 && Array.isArray(related)) {
    sanitized.related = related.filter(isPlainRecord).map((item) => sanitizeAttachment(item, depth + 1));
  }

  if (typeof alternative === 'boolean') {
    sanitized.alternative = alternative;
  } else if (depth < 5 && isPlainRecord(alternative)) {
    sanitized.alternative = sanitizeAttachment(alternative, depth + 1);
  }

  return sanitized as MessageAttachment;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The socket connects to an IP, so the certificate has to be checked against the configured hostname. */
function buildSslOptions(hostname: string): true | { servername: string } {
  // TLS doesn't allow an IP address as the server name; Node then checks the certificate against the IP itself.
  return isIP(hostname) ? true : { servername: hostname };
}

export class EmailJsProvider extends BaseProvider implements IEmailProvider {
  protected casing: CasingEnum = CasingEnum.KEBAB_CASE;
  readonly id = EmailProviderIdEnum.EmailJS;
  readonly channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  private client: SMTPClient | null = null;

  constructor(private readonly config: IEmailJsConfig) {
    super();
  }
  async sendMessage(
    emailOptions: IEmailOptions,
    bridgeProviderData: Record<string, unknown> = {}
  ): Promise<ISendMessageSuccessResponse> {
    await this.ensureClientInitialized();

    const headers: Message['header'] = {
      ...emailOptions.headers,
      from: emailOptions.from || this.config.from,
      to: emailOptions.to,
      subject: emailOptions.subject,
      text: emailOptions.text,
      attachment: this.mapAttachments(emailOptions),
      cc: emailOptions.cc,
      bcc: emailOptions.bcc,
    };

    if (emailOptions.replyTo) {
      headers['reply-to'] = emailOptions.replyTo;
    }

    const { Message: EmailJsMessage } = await import('emailjs');
    const merged = this.transform(bridgeProviderData, headers).body as Message['header'] & { attachment?: unknown };
    merged.attachment = stripLocalAttachmentSources(merged.attachment);
    const sent = await this.client?.sendAsync(new EmailJsMessage(merged));

    return {
      id: sent.header['message-id'] ?? '',
      date: sent.header.date,
    };
  }

  private async ensureClientInitialized() {
    if (!this.client) {
      const { host, port, secure, user, password } = this.config;
      const pinned = await resolveSafeSmtpPinnedTarget(
        host,
        port || (secure ? DEFAULT_SMTP_SSL_PORT : DEFAULT_SMTP_PORT),
        { secure }
      );

      const { SMTPClient: EmailJsClient } = await import('emailjs');
      this.client = new EmailJsClient({
        // Connect to the address that passed the check, so a second DNS lookup can't return a private one.
        host: pinned.address,
        port: pinned.port,
        ssl: secure ? buildSslOptions(pinned.hostname) : false,
        user,
        password,
      });
    }
  }

  async checkIntegration(options: IEmailOptions): Promise<ICheckIntegrationResponse> {
    return {
      success: true,
      message: 'Integrated successfully!',
      code: CheckIntegrationResponseEnum.SUCCESS,
    };
  }

  private mapAttachments(emailOptions: IEmailOptions) {
    const attachmentsModel: MessageAttachment[] = emailOptions.attachments
      ? emailOptions.attachments.map((attachment) => {
          return {
            name: attachment.name,
            data: attachment.file.toString('base64'),
            type: attachment.mime,
            inline: Boolean(attachment.cid),
          };
        })
      : [];

    attachmentsModel?.push({ data: emailOptions.html, alternative: true });

    return attachmentsModel;
  }
}
