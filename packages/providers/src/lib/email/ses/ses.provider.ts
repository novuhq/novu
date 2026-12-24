import { GetAccountCommand, SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { EmailProviderIdEnum, getSesSmtpHost, isAllowedSesSmtpHost } from '@novu/shared';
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
  VerifyCredentialsStatusEnum,
} from '@novu/stateless';
import nodemailer, { SendMailOptions, Transporter } from 'nodemailer';
import SMTPTransport from 'nodemailer/lib/smtp-transport';
import MessageValidator from 'sns-validator';
import { BaseProvider, CasingEnum } from '../../../base.provider';
import { WithPassthrough } from '../../../utils/types';
import {
  classifyHttpStatus,
  verifyCredentialsResponse,
  verifyCredentialsWith,
} from '../../../utils/verify-credentials';
import { classifySmtpVerification } from '../../../utils/verify-smtp-credentials';
import { SESConfig } from './ses.config';

/** AWS error names for an access key it doesn't know or a secret that doesn't match it. */
const SES_REJECTED_CREDENTIAL_ERRORS = new Set([
  'InvalidClientTokenId',
  'UnrecognizedClientException',
  'SignatureDoesNotMatch',
  'InvalidSignatureException',
]);

/**
 * Reads the error of `GetAccount`. AWS authenticates the key before it checks permissions, so `AccessDenied`
 * means the key is known and only lacks `ses:GetAccount`, which a send-only IAM policy leaves out.
 */
function classifySesVerification(_httpStatus: number | undefined, error: unknown): VerifyCredentialsStatusEnum {
  const { name, $metadata } = (error ?? {}) as { name?: string; $metadata?: { httpStatusCode?: number } };

  if (name && SES_REJECTED_CREDENTIAL_ERRORS.has(name)) return VerifyCredentialsStatusEnum.INVALID;
  if (name === 'AccessDeniedException' || name === 'AccessDenied') return VerifyCredentialsStatusEnum.VALID;

  return classifyHttpStatus($metadata?.httpStatusCode);
}

/**
 * SES's mailbox simulator: it accepts mail from any account, the sandbox included, without verifying the recipient,
 * and its mail doesn't count toward the daily quota or the bounce and complaint rates. AWS bills it as a normal send.
 */
export const SES_VERIFY_RECIPIENT = 'success@simulator.amazonses.com';

/**
 * Reads the error of the test send. AWS checks the key, then the sender, so each answer says what would break a real
 * send. Messages are written here from the integration's own settings: AWS's text never reaches the user.
 */
function readSesTestSendError(
  error: unknown,
  { from, region, configurationSetName }: Pick<SESConfig, 'from' | 'region' | 'configurationSetName'>
): IVerifyCredentialsResponse {
  const { name, message, $metadata } = (error ?? {}) as {
    name?: string;
    message?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const invalid = (text: string) => ({ status: VerifyCredentialsStatusEnum.INVALID, message: text });

  if (name && SES_REJECTED_CREDENTIAL_ERRORS.has(name)) {
    return verifyCredentialsResponse(VerifyCredentialsStatusEnum.INVALID);
  }

  if (name === 'AccessDeniedException' || name === 'AccessDenied') {
    return invalid('AWS knows this key, but it isn’t allowed to send email through SES. Give it ses:SendEmail.');
  }

  if (name === 'MessageRejected' && /not verified/i.test(message ?? '')) {
    return invalid(
      `${from} isn’t a verified identity in SES in ${region}. Verify the address or its domain in that region, then check again.`
    );
  }

  if (name === 'MessageRejected') {
    return invalid(`SES refused to send from ${from} in ${region}.`);
  }

  if (name === 'MailFromDomainNotVerifiedException') {
    return invalid(`The custom MAIL FROM domain of ${from} isn’t verified in SES in ${region}.`);
  }

  if (name === 'AccountSuspendedException' || name === 'SendingPausedException') {
    return invalid(`Sending is paused for this SES account or its configuration set in ${region}.`);
  }

  if (name === 'NotFoundException' && configurationSetName) {
    return invalid(`SES has no configuration set named ${configurationSetName} in ${region}.`);
  }

  return verifyCredentialsResponse(classifyHttpStatus($metadata?.httpStatusCode));
}

/** The STARTTLS port of SES's SMTP interface; TLS is required, so nothing goes out in the clear. */
const SES_SMTP_PORT = 587;

/** The header that applies a configuration set to an email sent through SES's SMTP interface. */
const SES_SMTP_CONFIGURATION_SET_HEADER = 'X-SES-CONFIGURATION-SET';

/**
 * Reads the error of the test send over SMTP, as {@link readSesTestSendError} does for the API. SES answers in SMTP
 * replies: 535 for a login it refuses, 554 for a message it won't send. Messages are written here from the
 * integration's own settings: the server's text never reaches the user.
 */
function readSesSmtpTestSendError(
  error: unknown,
  { from, region, host, configurationSetName }: Pick<SESConfig, 'from' | 'region' | 'host' | 'configurationSetName'>
): IVerifyCredentialsResponse {
  const { response, responseCode } = (error ?? {}) as { response?: unknown; responseCode?: unknown };
  const reply = typeof response === 'string' ? response : '';
  const invalid = (text: string) => ({ status: VerifyCredentialsStatusEnum.INVALID, message: text });
  const status = classifySmtpVerification(undefined, error);

  if (status === VerifyCredentialsStatusEnum.INVALID) {
    return host
      ? invalid('SES refused this SMTP username and password.')
      : invalid(
          `SES refused this SMTP username and password in ${region}. SES SMTP credentials work only in the region they were created in.`
        );
  }

  if (responseCode !== 554) {
    return verifyCredentialsResponse(status);
  }

  if (/not verified/i.test(reply)) {
    return invalid(
      `${from} isn’t a verified identity in SES in ${region}. Verify the address or its domain in that region, then check again.`
    );
  }

  // Before the missing-set check: a paused set's reply names the configuration set too.
  if (/paused|suspended/i.test(reply)) {
    return invalid(`Sending is paused for this SES account or its configuration set in ${region}.`);
  }

  if (configurationSetName && /configuration set/i.test(reply)) {
    return invalid(`SES has no configuration set named ${configurationSetName} in ${region}.`);
  }

  return invalid(`SES refused to send from ${from} in ${region}.`);
}

export class SESEmailProvider extends BaseProvider implements IEmailProvider {
  id = EmailProviderIdEnum.SES;
  protected casing: CasingEnum = CasingEnum.CAMEL_CASE;
  channelType = ChannelTypeEnum.EMAIL as ChannelTypeEnum.EMAIL;
  /** Only for the access key method: SMTP credentials can't sign AWS API calls. */
  private readonly sesClient?: SESv2Client;

  constructor(private readonly config: SESConfig) {
    super();

    if (!this.usesSmtp) {
      this.sesClient = new SESv2Client({
        region: this.config.region,
        credentials: {
          accessKeyId: this.config.accessKeyId ?? '',
          secretAccessKey: this.config.secretAccessKey ?? '',
        },
      });
    }
  }

  private get usesSmtp(): boolean {
    return this.config.authMethod === 'smtp';
  }

  /** SES's SMTP endpoint the integration sends to: the one it names, or SES's own in its region. */
  private getSmtpHost(): string {
    return this.config.host?.trim() || getSesSmtpHost(this.config.region);
  }

  /**
   * Opens an SMTP transport to SES for one operation. The host must be one of AWS's SMTP endpoints, so the SES
   * integration can't be pointed at any other mail server.
   */
  private async withSmtpTransport<T>(operation: (transport: Transporter<SMTPTransport.SentMessageInfo>) => Promise<T>) {
    const host = this.getSmtpHost();

    if (!isAllowedSesSmtpHost(host)) {
      throw new Error('The SMTP host is not an Amazon SES or Mail Manager SMTP endpoint.');
    }

    const transport = nodemailer.createTransport({
      host,
      port: SES_SMTP_PORT,
      secure: false,
      requireTLS: true,
      auth: { user: this.config.user, pass: this.config.password },
      connectionTimeout: 10000,
      socketTimeout: 10000,
      // Block local file reads / URL fetches from passthrough-supplied mail fields. See NodemailerProvider.
      disableFileAccess: true,
      disableUrlAccess: true,
    });

    try {
      return await operation(transport);
    } finally {
      transport.close();
    }
  }

  private getSesClient(): SESv2Client {
    if (!this.sesClient) {
      throw new Error('This Amazon SES integration authenticates with SMTP credentials, not an access key.');
    }

    return this.sesClient;
  }

  /** SES's message ID as Novu stores it, so delivery events (see {@link buildMessageId}) find the message. */
  private formatMessageId(sesMessageId: string): string {
    // nodemailer's SES transport uses `email` as the host for us-east-1 and the region name everywhere else
    const host = this.config.region === 'us-east-1' ? 'email' : this.config.region;

    return `<${sesMessageId}@${host}.amazonses.com>`;
  }

  /**
   * The ID SES gave the email. Over the API, nodemailer returns it already. Over SMTP, it's in SES's reply
   * (`250 Ok <id>`), while nodemailer's `messageId` is the Message-ID header, which SES's events don't carry.
   */
  private getSentMessageId(info: { messageId?: string; response?: string } | undefined): string | undefined {
    if (!this.usesSmtp) return info?.messageId;

    const sesMessageId = info?.response?.match(/^250 Ok (\S+)/i)?.[1];

    return sesMessageId ? this.formatMessageId(sesMessageId) : info?.messageId;
  }

  private async sendMail(
    { html, text, alternatives = [], to, from, senderName, subject, attachments, cc, bcc, replyTo, headers = {} },
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ) {
    const configurationSetName = this.config.configurationSetName;
    const sendHeaders =
      this.usesSmtp && configurationSetName
        ? { ...headers, [SES_SMTP_CONFIGURATION_SET_HEADER]: configurationSetName }
        : headers;

    const mailOptions = this.transform(bridgeProviderData, {
      to,
      html,
      text,
      ...(alternatives.length ? { alternatives } : {}),
      subject,
      attachments,
      from: {
        address: from,
        name: senderName,
      },
      cc,
      bcc,
      replyTo,
      ...(sendHeaders && Object.keys(sendHeaders).length > 0 && { headers: sendHeaders }),
      ...(!this.usesSmtp &&
        configurationSetName && {
          ses: { ConfigurationSetName: configurationSetName },
        }),
    }).body as SendMailOptions;

    if (this.usesSmtp) {
      return await this.withSmtpTransport((transport) => transport.sendMail(mailOptions));
    }

    const transporter = nodemailer.createTransport({
      SES: { sesClient: this.getSesClient(), SendEmailCommand },
      // Block local file reads / URL fetches from passthrough-supplied mail fields. See NodemailerProvider.
      disableFileAccess: true,
      disableUrlAccess: true,
    });

    return await transporter.sendMail(mailOptions);
  }

  async sendMessage(
    { html, text, alternatives, to, from, subject, attachments, cc, bcc, replyTo, senderName, headers }: IEmailOptions,
    bridgeProviderData: WithPassthrough<Record<string, unknown>> = {}
  ): Promise<ISendMessageSuccessResponse> {
    const info = await this.sendMail(
      {
        from: from || this.config.from,
        senderName: senderName || this.config.senderName,
        to,
        subject,
        html,
        text,
        alternatives,
        attachments: attachments?.map((attachment) => ({
          filename: attachment?.name,
          content: attachment.file,
          contentType: attachment.mime,
          cid: attachment.cid,
          contentDisposition: attachment.disposition ?? (attachment.cid ? 'inline' : undefined),
        })),
        cc,
        bcc,
        replyTo,
        headers,
      },
      bridgeProviderData
    );

    return {
      id: this.getSentMessageId(info),
      date: new Date().toISOString(),
    };
  }

  getMessageId(body: unknown | unknown[]): string[] {
    const parsedBody = this.jsonParseBody(body);

    if (Array.isArray(parsedBody)) {
      return parsedBody.map((item) => this.buildMessageId(item)).filter((item) => item !== undefined);
    }

    return [this.buildMessageId(parsedBody)].filter((item) => item !== undefined);
  }

  private jsonParseBody(body: unknown) {
    // Extract actual webhook data from SNS notification wrapper if present
    let extractedMessage = null;

    // Check if this is an SNS notification containing webhook data
    if (this.isSnsNotificationWithMessage(body)) {
      try {
        // Parse the nested Message field which contains the actual SES webhook data
        extractedMessage = JSON.parse((body as Record<string, unknown>).Message as string);
      } catch {
        throw new Error('Failed to parse SNS Message field');
      }
    }

    return { ...(body as Record<string, unknown>), ...(extractedMessage && { Message: extractedMessage }) };
  }

  parseEventBody(body: unknown | unknown[], _identifier: string): IEmailEventBody | undefined {
    if (!body) {
      return undefined;
    }

    const parsedBody = this.jsonParseBody(body);

    if (!parsedBody || !parsedBody.Message) {
      return undefined;
    }

    const message = parsedBody as Record<string, unknown>;
    const messageData = message.Message as Record<string, unknown>;
    const status = this.getStatus(messageData.eventType as string);

    if (status === undefined) {
      return undefined;
    }

    const mailData = messageData.mail as Record<string, unknown>;

    return {
      status,
      date: new Date(mailData.timestamp as string).toISOString(),
      externalId: mailData.messageId as string,
      row: JSON.stringify(body),
      attempts: undefined,
      response: undefined,
    };
  }

  /**
   * Checks if this is an SNS notification containing a Message field with webhook data
   */
  private isSnsNotificationWithMessage(body: unknown): boolean {
    const snsBody = body as Record<string, unknown>;
    return (
      snsBody?.Type === 'Notification' && typeof snsBody?.Message === 'string' && (snsBody.Message as string).length > 0
    );
  }

  /**
   * The `Subscription` event status is not considered since it is not an action
   * or outcome of the event but the state of the subscriber preferences.
   */
  private getStatus(event: string): EmailEventStatusEnum | undefined {
    switch (event) {
      case 'Bounce':
        return EmailEventStatusEnum.BOUNCED;
      case 'Complaint':
        return EmailEventStatusEnum.COMPLAINT;
      case 'Delivery':
        return EmailEventStatusEnum.DELIVERED;
      case 'Send':
        return EmailEventStatusEnum.SENT;
      case 'Reject':
        return EmailEventStatusEnum.REJECTED;
      case 'Open':
        return EmailEventStatusEnum.OPENED;
      case 'Click':
        return EmailEventStatusEnum.CLICKED;
      case 'DeliveryDelay':
        return EmailEventStatusEnum.DELAYED;
      default:
        return undefined;
    }
  }

  /**
   * Sends a test email from the From address to SES's mailbox simulator, the way a real send goes: a key AWS accepts
   * still can't send from an identity that isn't verified in the region, and only a send shows that.
   * Without a From address there's no sender to check, so it reads the account to check the key alone.
   * With SMTP credentials the test send goes over SMTP, and without a From address it only logs in.
   */
  async verifyCredentials(): Promise<IVerifyCredentialsResponse> {
    if (this.usesSmtp) {
      return this.verifySmtpCredentials();
    }

    const { from, region, configurationSetName } = this.config;
    const sesClient = this.getSesClient();

    if (!from) {
      return verifyCredentialsWith(() => sesClient.send(new GetAccountCommand({})), classifySesVerification);
    }

    try {
      await sesClient.send(
        new SendEmailCommand({
          FromEmailAddress: from,
          Destination: { ToAddresses: [SES_VERIFY_RECIPIENT] },
          Content: {
            Simple: {
              Subject: { Data: 'Novu: checking your Amazon SES integration' },
              Body: {
                Text: {
                  Data: 'Novu sent this to the SES mailbox simulator to check that it can send from this address.',
                },
              },
            },
          },
          ...(configurationSetName && { ConfigurationSetName: configurationSetName }),
        })
      );

      return verifyCredentialsResponse(VerifyCredentialsStatusEnum.VALID);
    } catch (error) {
      return readSesTestSendError(error, { from, region, configurationSetName });
    }
  }

  private async verifySmtpCredentials(): Promise<IVerifyCredentialsResponse> {
    const { from, region, host, configurationSetName } = this.config;

    if (!isAllowedSesSmtpHost(this.getSmtpHost())) {
      return {
        status: VerifyCredentialsStatusEnum.INVALID,
        message: 'The SMTP host must be an Amazon SES or Mail Manager SMTP endpoint.',
      };
    }

    if (!from) {
      return verifyCredentialsWith(
        () => this.withSmtpTransport((transport) => transport.verify()),
        classifySmtpVerification
      );
    }

    try {
      await this.withSmtpTransport((transport) =>
        transport.sendMail({
          from,
          to: SES_VERIFY_RECIPIENT,
          subject: 'Novu: checking your Amazon SES integration',
          text: 'Novu sent this to the SES mailbox simulator to check that it can send from this address.',
          ...(configurationSetName && { headers: { [SES_SMTP_CONFIGURATION_SET_HEADER]: configurationSetName } }),
        })
      );

      return verifyCredentialsResponse(VerifyCredentialsStatusEnum.VALID);
    } catch (error) {
      return readSesSmtpTestSendError(error, { from, region, host, configurationSetName });
    }
  }

  async checkIntegration(): Promise<ICheckIntegrationResponse> {
    try {
      await this.sendMail({
        html: '',
        text: 'This is a Test mail to test your Amazon SES integration',
        to: 'no-reply@novu.co',
        from: this.config.from,
        subject: 'Test SES integration',
        attachments: {},
        bcc: [],
        cc: [],
        replyTo: this.config.from,
        senderName: this.config.senderName,
      });

      return {
        success: true,
        message: 'Integrated Successfully',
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

  async verifySignature({
    rawBody: _rawBody,
    headers = {},
    body,
  }: {
    rawBody: unknown;
    headers?: Record<string, string>;
    body?: Record<string, unknown>;
  }): Promise<{ success: boolean; message?: string }> {
    try {
      // Parse the raw body if it's a string
      const snsMessage = typeof body === 'string' ? JSON.parse(body) : body;

      // Validate that this looks like an SNS message
      if (!this.isValidSnsMessage(snsMessage)) {
        return {
          success: false,
          message: 'Invalid SNS message structure',
        };
      }

      // Check if this is a subscription confirmation or notification
      const messageType = headers['x-amz-sns-message-type'] || (snsMessage as Record<string, unknown>).Type;

      if (!messageType || !['SubscriptionConfirmation', 'Notification'].includes(messageType as string)) {
        return {
          success: false,
          message: `Unsupported SNS message type: ${messageType}`,
        };
      }

      const additionalValidation = this.performAdditionalSecurityChecks(snsMessage as Record<string, unknown>);
      if (!additionalValidation.success) {
        return additionalValidation;
      }

      return await this.verifyCryptographicSignature(snsMessage as Record<string, unknown>);
    } catch (error) {
      return {
        success: false,
        message: `SNS signature verification error: ${error instanceof Error ? error.message : 'Unknown error'}`,
      };
    }
  }

  /**
   * Validates that the message has the required SNS structure
   */
  private isValidSnsMessage(message: unknown): boolean {
    if (!message || typeof message !== 'object') {
      return false;
    }

    // Required fields for all SNS messages
    const requiredFields = [
      'Type',
      'MessageId',
      'TopicArn',
      'Timestamp',
      'SignatureVersion',
      'Signature',
      'SigningCertURL',
    ];

    return requiredFields.every((field) => message.hasOwnProperty(field));
  }

  /**
   * Performs additional security validation beyond basic signature verification
   * to reduce attack vectors and minimize latency by avoiding AWS SigningCert API calls
   */
  private performAdditionalSecurityChecks(snsMessage: Record<string, unknown>): { success: boolean; message?: string } {
    // Validate timestamp to prevent replay attacks (within 15 minutes)
    const messageTime = new Date(snsMessage.Timestamp as string).getTime();
    const currentTime = Date.now();
    const fifteenMinutes = 15 * 60 * 1000;

    if (currentTime - messageTime > fifteenMinutes) {
      return {
        success: false,
        message: 'SNS message timestamp is too old (replay attack prevention)',
      };
    }

    // Validate the SigningCertURL is from AWS
    const certUrl = snsMessage.SigningCertURL as string;
    if (!this.isValidAwsCertificateUrl(certUrl)) {
      return {
        success: false,
        message: 'Invalid AWS certificate URL',
      };
    }

    // sns-validator accepts SignatureVersion 1 (RSA-SHA1) and 2 (RSA-SHA256).
    if (snsMessage.SignatureVersion !== '1' && snsMessage.SignatureVersion !== '2') {
      return {
        success: false,
        message: `Unsupported signature version: ${snsMessage.SignatureVersion}`,
      };
    }

    // Validate region matches if configured
    if (this.config.region) {
      const topicRegion = this.extractRegionFromTopicArn(snsMessage.TopicArn as string);
      if (topicRegion && topicRegion !== this.config.region) {
        return {
          success: false,
          message: `Topic region ${topicRegion} does not match configured region ${this.config.region}`,
        };
      }
    }

    return {
      success: true,
      message: 'SNS signature verification successful',
    };
  }

  /**
   * Validates that the certificate URL is from AWS SNS.
   * AWS hosts SNS signing certs only at sns.<region>.amazonaws.com under the
   * canonical /SimpleNotificationService-*.pem path — never on s3.amazonaws.com.
   */
  private isValidAwsCertificateUrl(url: string): boolean {
    if (!url) return false;

    try {
      const parsedUrl = new URL(url);

      if (parsedUrl.protocol !== 'https:') {
        return false;
      }

      const hostnameAllowed =
        parsedUrl.hostname === 'sns.amazonaws.com' || this.isValidSnsRegionalEndpoint(parsedUrl.hostname);
      if (!hostnameAllowed) {
        return false;
      }

      return /^\/SimpleNotificationService(-[A-Za-z0-9]+)?\.pem$/.test(parsedUrl.pathname);
    } catch {
      return false;
    }
  }

  /**
   * Validates SNS regional endpoints to prevent subdomain injection attacks
   * Uses comprehensive regex pattern that supports all current and future AWS regions
   * while maintaining security by validating the complete hostname structure
   */
  private isValidSnsRegionalEndpoint(hostname: string): boolean {
    // AWS region patterns:
    const validSnsHostnamePattern =
      /^sns\.((?:[a-z]{2}(?:-gov)?-(?:central|north|south|east|west|northeast|northwest|southeast|southwest)-[1-9])|(?:cn-(?:north|northwest)-1))\.amazonaws\.com$/;

    const match = hostname.match(validSnsHostnamePattern);
    if (!match) {
      return false;
    }

    const region = match[1];

    // Reconstruct expected hostname from validated components and compare exactly
    // This prevents bypass attacks by ensuring exact match
    const expectedHostname = `sns.${region}.amazonaws.com`;
    return hostname === expectedHostname;
  }

  /**
   * Extracts region from SNS Topic ARN
   */
  private extractRegionFromTopicArn(topicArn: string): string | null {
    if (!topicArn) return null;

    // ARN format: arn:aws:sns:region:account-id:topic-name
    const arnParts = topicArn.split(':');
    if (arnParts.length >= 4 && arnParts[0] === 'arn' && arnParts[1] === 'aws' && arnParts[2] === 'sns') {
      return arnParts[3];
    }

    return null;
  }

  private async verifyCryptographicSignature(
    snsMessage: Record<string, unknown>
  ): Promise<{ success: boolean; message?: string }> {
    return new Promise((resolve) => {
      // Restrict the SigningCertURL host to AWS SNS endpoints. sns-validator's default
      // pattern allows any sns.*.amazonaws.com host; we still rely on
      // performAdditionalSecurityChecks for path-pinning to /SimpleNotificationService-*.pem.
      const validator = new MessageValidator(/^sns\.[a-zA-Z0-9-]{3,}\.amazonaws\.com(\.cn)?$/);

      validator.validate(snsMessage, (err) => {
        if (err) {
          resolve({
            success: false,
            message: `Signature verification failed: ${err.message}`,
          });
          return;
        }

        resolve({ success: true, message: 'Cryptographic signature verification successful' });
      });
    });
  }

  private buildMessageId(body: Record<string, unknown>): string | undefined {
    // biome-ignore lint/suspicious/noExplicitAny: <explanation> x
    if (!(body?.Message as any)?.mail?.messageId) {
      return undefined;
    }

    const message = body.Message as Record<string, unknown>;
    const mailData = message.mail as Record<string, unknown>;

    if (mailData.messageId) {
      // has to equal the id sendMessage returns, which is what we store on the message
      return this.formatMessageId(mailData.messageId as string);
    }

    throw new Error('Unable to extract message ID from webhook body');
  }
}
