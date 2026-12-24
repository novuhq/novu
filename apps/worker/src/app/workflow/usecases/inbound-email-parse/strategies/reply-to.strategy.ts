import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
  AttachmentRehydrator,
  CompileTemplate,
  createHash,
  FeatureFlagsService,
  getEffectiveJobPayload,
  HandlebarsDisabledException,
} from '@novu/application-generic';
import {
  EnvironmentEntity,
  EnvironmentRepository,
  JobEntity,
  JobRepository,
  MessageEntity,
  MessageRepository,
  NotificationEntity,
  NotificationRepository,
  NotificationTemplateEntity,
  NotificationTemplateRepository,
  SubscriberEntity,
  SubscriberRepository,
} from '@novu/dal';
import { ChannelTypeEnum, FeatureFlagsKeysEnum, InboundEmailAttachment, StepTypeEnum } from '@novu/shared';
import { safeOutboundJsonRequest } from '@novu/shared/utils/safe-outbound-http';
import {
  assertSafeOutboundUrl,
  normalizeOutboundHttpUrl,
  SsrfBlockedError,
} from '@novu/shared/utils/ssrf-url-validation';
import { InboundEmailParseCommand } from '../inbound-email-parse.command';
import {
  InboundParseOutcome,
  InboundParseProcessingError,
  toCustomerDeliveryFailureMessage,
} from '../inbound-parse-outcome';

const LOG_CONTEXT = 'ReplyToStrategy';

type ResolvedReplyToContext = {
  organizationId: string;
  environmentId: string;
  transactionId: string;
};

/**
 * What a reply needs from the run that sent the email, whether it was resolved from the email job or, with
 * IS_FINISHED_JOB_READS_DISABLED on, from the email message.
 */
type ReplyToEntities = {
  template: NotificationTemplateEntity;
  notification: NotificationEntity;
  subscriber: Pick<SubscriberEntity, '_id' | 'subscriberId'>;
  environment: Pick<EnvironmentEntity, '_id' | 'apiKeys' | 'dns'>;
  message: MessageEntity | null;
  organizationId: string;
  jobId: string;
  templateIdentifier: string;
  payload: Record<string, unknown>;
  replyCallbackUrl?: string;
};

@Injectable()
export class ReplyToStrategy {
  constructor(
    private jobRepository: JobRepository,
    private messageRepository: MessageRepository,
    private notificationRepository: NotificationRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private subscriberRepository: SubscriberRepository,
    private environmentRepository: EnvironmentRepository,
    private featureFlagsService: FeatureFlagsService,
    private compileTemplate: CompileTemplate,
    private attachmentRehydrator: AttachmentRehydrator
  ) {}

  async execute(
    command: InboundEmailParseCommand,
    recipientAddress = command.to[0].address
  ): Promise<InboundParseOutcome> {
    const { domain, transactionId, environmentId } = this.splitTo(recipientAddress);

    Logger.log({ domain, transactionId, environmentId }, 'Processing reply-to email', LOG_CONTEXT);

    const {
      template,
      notification,
      subscriber,
      environment,
      message,
      organizationId,
      jobId,
      templateIdentifier,
      payload: effectivePayload,
      replyCallbackUrl: currentParseWebhook,
    } = await this.resolveEntities(transactionId, environmentId);

    // Tenant context is fully resolved here; failures from this point on carry it
    // so the centralized emit point can still write a request log row.
    const resolved: ResolvedReplyToContext = {
      organizationId,
      environmentId,
      transactionId,
    };

    if (domain !== environment?.dns?.inboundParseDomain) {
      this.fail(resolved, 422, 'Domain is not in environment white list');
    }

    if (!currentParseWebhook) {
      this.fail(
        resolved,
        422,
        `Missing parse webhook on template ${template._id} job ${jobId} transactionId ${transactionId}.`
      );
    }

    let compiledDomain: string;
    try {
      compiledDomain = await this.compileTemplate.execute({
        context: { organizationId, source: 'runtime' },
        template: currentParseWebhook as string,
        data: effectivePayload,
      });
    } catch (err) {
      if (err instanceof HandlebarsDisabledException) {
        this.fail(resolved, 422, `Reply callback URL could not be rendered: ${err.message}`);
      }
      throw err;
    }

    const requestUrl = normalizeOutboundHttpUrl(compiledDomain);

    if (!requestUrl) {
      this.fail(resolved, 422, 'Reply callback URL blocked (SSRF): Invalid URL format.');
    }

    try {
      assertSafeOutboundUrl(requestUrl);
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        this.fail(resolved, 422, `Reply callback URL blocked (SSRF): ${err.message}`);
      }
      throw err;
    }

    // HMAC is built only after the URL passes the synchronous policy check.
    // safeOutboundJsonRequest below performs the connect-time DNS guard and
    // re-runs the policy on every redirect target.
    const rehydratedAttachments: InboundEmailAttachment[] = await this.attachmentRehydrator.rehydrate(
      command.attachments
    );
    const userPayload: IUserWebhookPayload = {
      hmac: createHash(environment?.apiKeys[0]?.key, subscriber.subscriberId) || '',
      transactionId,
      payload: effectivePayload,
      templateIdentifier,
      template,
      notification,
      message,
      mail: { ...command, attachments: rehydratedAttachments },
    };

    try {
      await safeOutboundJsonRequest({ url: requestUrl, method: 'POST', body: userPayload });
    } catch (err) {
      if (err instanceof SsrfBlockedError) {
        this.fail(resolved, 422, `Reply callback URL blocked (SSRF): ${err.message}`);
      }
      this.fail(
        resolved,
        502,
        `Reply callback delivery failed: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    }

    return { ...resolved, strategy: 'reply-to', status: 200 };
  }

  private fail(resolved: ResolvedReplyToContext, status: number, message: string): never {
    Logger.error(message, LOG_CONTEXT);
    const customerMessage = toCustomerDeliveryFailureMessage(status, message);
    throw new InboundParseProcessingError(message, {
      ...resolved,
      strategy: 'reply-to',
      status,
      message: customerMessage,
    });
  }

  private splitTo(address: string) {
    const userNameDelimiter = '-nv-e=';

    const [user, domain] = address.split('@');
    const toMetaIds = user.split('+')[1];

    if (!toMetaIds) {
      this.throwError(`Missing metadata segment in address ${address}`);
    }

    const [transactionId, environmentId] = (toMetaIds as string).split(userNameDelimiter);

    if (!transactionId) {
      this.throwError(`Missing transactionId on address ${address}`);
    }

    if (!domain) {
      this.throwError(`Missing domain on address ${address}`);
    }

    if (!environmentId) {
      this.throwError(`Missing environmentId on address ${address}`);
    }

    return { domain, transactionId, environmentId };
  }

  private throwError(error: string): never {
    Logger.error(error, LOG_CONTEXT);
    throw new BadRequestException(error);
  }

  private async resolveEntities(transactionId: string, environmentId: string): Promise<ReplyToEntities> {
    const emailMessage = await this.messageRepository.findOne({
      transactionId,
      _environmentId: environmentId,
      channel: ChannelTypeEnum.EMAIL,
    });

    if (emailMessage && (await this.isFinishedJobReadsDisabled(emailMessage))) {
      return this.getEntitiesFromMessage(emailMessage);
    }

    const { template, notification, subscriber, environment, job, message } = await this.getEntities(
      transactionId,
      environmentId
    );

    return {
      template,
      notification,
      subscriber,
      environment,
      message,
      organizationId: job._organizationId,
      jobId: job._id,
      templateIdentifier: job.identifier,
      // Payload-dedup: the email job may not carry its own payload; fall back to
      // the parent notification's payload for template compilation and webhook.
      payload: getEffectiveJobPayload(job, notification) ?? {},
      replyCallbackUrl: template?.steps?.find((step) => step?._id?.toString() === job?.step?._id)?.replyCallback?.url,
    };
  }

  private isFinishedJobReadsDisabled(message: MessageEntity): Promise<boolean> {
    return this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_FINISHED_JOB_READS_DISABLED,
      defaultValue: false,
      organization: { _id: message._organizationId },
      environment: { _id: message._environmentId },
    });
  }

  /**
   * Resolves the run from the email message it sent, so a reply still works after the run's jobs are gone.
   * The step is matched by the message template the email was rendered from (its own or one of its variants'),
   * then by step identifier.
   */
  private async getEntitiesFromMessage(message: MessageEntity): Promise<ReplyToEntities> {
    const environmentId = message._environmentId;

    const [template, notification, subscriber, environment] = await Promise.all([
      this.notificationTemplateRepository.findOne({ _id: message._templateId, _environmentId: environmentId }, 'steps'),
      this.notificationRepository.findOne({ _id: message._notificationId, _environmentId: environmentId }),
      this.subscriberRepository.findOne({ _id: message._subscriberId, _environmentId: environmentId }, 'subscriberId'),
      this.environmentRepository.findOne(
        { _id: environmentId, _organizationId: message._organizationId },
        'apiKeys dns'
      ),
    ]);

    if (!template || !notification || !subscriber || !environment) {
      this.throwError(`Missing workflow, workflow run, subscriber or environment for message ${message._id}`);
    }

    const messageTemplateId = message._messageTemplateId?.toString();
    const isRenderedFrom = (candidate?: { _templateId?: string }) =>
      !!messageTemplateId && candidate?._templateId?.toString() === messageTemplateId;
    // An email sent from a variant stores the variant's template; the reply callback is on its parent step.
    const replyStep =
      template?.steps?.find((step) => isRenderedFrom(step) || step?.variants?.some(isRenderedFrom)) ??
      template?.steps?.find((step) => !!message.stepId && step?.stepId === message.stepId);

    return {
      template,
      notification,
      subscriber,
      environment,
      message,
      organizationId: message._organizationId,
      jobId: message._jobId,
      templateIdentifier: message.templateIdentifier,
      payload: notification.payload ?? {},
      replyCallbackUrl: replyStep?.replyCallback?.url,
    };
  }

  private async getEntities(transactionId: string, environmentId: string) {
    const partial: Partial<JobEntity> = { transactionId, _environmentId: environmentId, type: StepTypeEnum.EMAIL };

    const { template, notification, subscriber, environment, ...job } = await this.jobRepository.findOnePopulate({
      query: partial as JobEntity,
      selectTemplate: 'steps',
      selectSubscriber: 'subscriberId',
      selectEnvironment: 'apiKeys dns',
    });

    const message = await this.messageRepository.findOne({
      transactionId,
      _environmentId: environment._id,
      _subscriberId: subscriber._id,
    });

    return { template, notification, subscriber, environment, job, message };
  }
}

type MailMetadata = Omit<InboundEmailParseCommand, 'attachments'> & {
  attachments?: InboundEmailAttachment[];
};

export interface IUserWebhookPayload {
  transactionId: string;
  templateIdentifier: string;
  payload: Record<string, unknown>;
  template: NotificationTemplateEntity;
  notification: NotificationEntity;
  message: MessageEntity | null;
  mail: MailMetadata;
  hmac: string;
}
