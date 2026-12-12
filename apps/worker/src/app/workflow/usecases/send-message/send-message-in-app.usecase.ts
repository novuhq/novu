import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  buildMessageCountKey,
  CompileInAppTemplate,
  CompileInAppTemplateCommand,
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  DetailEnum,
  GetNovuProviderCredentials,
  InstrumentUsecase,
  InvalidateCacheService,
  messageWebhookMapper,
  SelectIntegration,
  SelectVariant,
  SendWebhookMessage,
  WebSocketsQueueService,
} from '@novu/application-generic';

import { MessageEntity, MessageRepository, MessageTemplateEntity, SubscriberRepository } from '@novu/dal';
import { InAppOutput } from '@novu/framework/internal';
import {
  ActorTypeEnum,
  ChannelTypeEnum,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  inAppMessageFromBridgeOutputs,
  WebhookEventEnum,
  WebhookObjectTypeEnum,
  WebSocketEventEnum,
} from '@novu/shared';
import { addBreadcrumb } from '@sentry/node';
import { PlatformException } from '../../../shared/utils';
import { sanitizeInAppContent } from './sanitize-in-app-content';
import { SendMessageBase } from './send-message.base';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { SendMessageResult, SendMessageStatus } from './send-message-type.usecase';

@Injectable()
export class SendMessageInApp extends SendMessageBase {
  channelType = ChannelTypeEnum.IN_APP;

  constructor(
    private invalidateCache: InvalidateCacheService,
    protected messageRepository: MessageRepository,
    private webSocketsQueueService: WebSocketsQueueService,
    protected createExecutionDetails: CreateExecutionDetails,
    protected subscriberRepository: SubscriberRepository,
    protected selectIntegration: SelectIntegration,
    protected getNovuProviderCredentials: GetNovuProviderCredentials,
    protected selectVariant: SelectVariant,
    protected moduleRef: ModuleRef,
    protected compileInAppTemplate: CompileInAppTemplate,
    private sendWebhookMessage: SendWebhookMessage
  ) {
    super(
      messageRepository,
      createExecutionDetails,
      subscriberRepository,
      selectIntegration,
      getNovuProviderCredentials,
      selectVariant,
      moduleRef
    );
  }

  @InstrumentUsecase()
  public async execute(command: SendMessageChannelCommand): Promise<SendMessageResult> {
    if (!command.step.template) throw new PlatformException('Template not found');

    addBreadcrumb({
      message: 'Sending In App',
    });

    const selection = await this.getIntegration({
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      channelType: ChannelTypeEnum.IN_APP,
      userId: command.userId,
      filterData: this.getIntegrationFilterData(command),
    });

    if (!selection) {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.SUBSCRIBER_NO_ACTIVE_INTEGRATION,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
        })
      );

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.SUBSCRIBER_NO_ACTIVE_INTEGRATION,
      };
    }

    const { integration } = selection;
    await this.sendSelectedIntegrationExecution(command.job, selection);
    const { step } = command;
    if (!step.template) throw new PlatformException('Template not found');

    let content = '';

    const { actor } = command.step.template;

    const { subscriber } = command.compileContext;
    const template = await this.processVariants(command);

    if (template) {
      step.template = template;
    }

    try {
      if (!command.bridgeData) {
        const i18nInstance = await this.initiateTranslations(
          command.environmentId,
          command.organizationId,
          subscriber.locale
        );

        const compiled = await this.compileInAppTemplate.execute(
          CompileInAppTemplateCommand.create({
            source: 'runtime',
            organizationId: command.organizationId,
            environmentId: command.environmentId,
            payload: this.getCompilePayload(command.compileContext),
            content: step.template.content as string,
            cta: step.template.cta,
            userId: command.userId,
          }),
          i18nInstance
        );
        content = sanitizeInAppContent(compiled.content);

        step.template = withCompiledCta(step.template, compiled);
      }
    } catch (e) {
      await this.sendErrorHandlebars(command.job, e.message);

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.MESSAGE_CONTENT_NOT_GENERATED,
      };
    }

    const messagePayload = { ...command.payload };
    delete messagePayload.attachments;

    let oldMessage: MessageEntity | null = null;
    /*
     * Only Stateful Workflows have a _templateId and _messageTemplateId, Stateless Workflows don't.
     * MongoDB will NOT throw an error when query attributes are missing, it will simply ignore them.
     * Therefore it's necessary to check for both before attempting to find the old message, otherwise
     * we risk finding a message that shares the other attributes. This is true for Stateless Workflows
     * that contain multiple in-app steps.
     *
     * Both _templateId and _messageTemplateId are actually required attributes of the MessageEntity,
     * however the `messageRepository` typings are currently incorrect, allowing for any attribute
     * to be passed in untyped.
     *
     * TODO: Fix the repository typings to allow for type-safe attribute access.
     *
     * TODO: After typing fixes, apply an approach that normalizes the _templateId and _messageTemplateId
     * for Stateless and Stateful Workflows to the same attribute, so that we can use a single query to
     * find the old message.
     */
    if (command._templateId && step.template._id) {
      oldMessage = await this.messageRepository.findOne({
        _notificationId: command.notificationId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        _subscriberId: command._subscriberId,
        _templateId: command._templateId,
        _messageTemplateId: step.template._id,
        templateIdentifier: command.identifier,
        transactionId: command.transactionId,
        providerId: integration.providerId,
        _feedId: step.template._feedId,
        channel: ChannelTypeEnum.IN_APP,
      });
    }

    let message: MessageEntity | null = null;

    await this.invalidateCache.invalidateQuery({
      key: buildMessageCountKey().invalidate({
        subscriberId: command.subscriberId,
        _environmentId: command.environmentId,
      }),
    });

    // V2 data
    const bridgeOutputs = command.bridgeData?.outputs as InAppOutput;
    const inAppMessage = inAppMessageFromBridgeOutputs(bridgeOutputs);

    const additionalFields: Partial<
      Pick<MessageEntity, 'content' | 'subject' | 'avatar' | 'payload' | 'cta' | 'tags' | 'data' | 'severity'>
    > = {
      content: (this.storeContent() ? inAppMessage.content || content : null) as string,
      cta: bridgeOutputs ? inAppMessage.cta : step.template.cta,
      subject: inAppMessage.subject,
      avatar: inAppMessage.avatar,
      payload: messagePayload,
      data: inAppMessage.data,
      tags: command.tags,
      severity: command.severity,
    };

    if (!oldMessage) {
      message = await this.messageRepository.create({
        deliveredAt: [new Date()],
        _notificationId: command.notificationId,
        _organizationId: command.organizationId,
        _environmentId: command.environmentId,
        _subscriberId: command._subscriberId,
        _templateId: command._templateId,
        _messageTemplateId: step.template._id,
        templateIdentifier: command.identifier,
        stepId: command.step.stepId,
        transactionId: command.transactionId,
        providerId: integration.providerId,
        _feedId: step.template._feedId,
        channel: ChannelTypeEnum.IN_APP,
        _jobId: command.jobId,
        contextKeys: command.contextKeys,
        ...(actor &&
          actor.type !== ActorTypeEnum.NONE && {
            actor,
            _actorId: command.job?._actorId,
          }),
        ...additionalFields,
      });
    }

    if (oldMessage) {
      message = await this.messageRepository.findOneAndUpdate(
        { _environmentId: command.environmentId, _id: oldMessage._id },
        {
          $set: {
            seen: false,
            createdAt: new Date(),
            updatedAt: new Date(),
            ...additionalFields,
          },
        },
        {
          timestamps: false,
          strict: false,
        }
      );
    }

    if (!message) throw new PlatformException('Message not found');

    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
        messageId: message._id,
        providerId: integration.providerId,
        detail: DetailEnum.MESSAGE_CREATED,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.PENDING,
        isTest: false,
        isRetry: false,
      })
    );

    await this.webSocketsQueueService.add({
      name: 'sendMessage',
      data: {
        event: WebSocketEventEnum.RECEIVED,
        userId: command._subscriberId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        contextKeys: command.contextKeys,
        payload: {
          messageId: message._id,
        },
      },
      options: {
        removeOnComplete: true,
        removeOnFail: true,
      },
      groupId: command.organizationId,
    });

    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
        messageId: message._id,
        providerId: integration.providerId,
        detail: DetailEnum.MESSAGE_SENT,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.SUCCESS,
        isTest: false,
        isRetry: false,
      })
    );

    await this.sendWebhookMessage.execute({
      eventType: WebhookEventEnum.MESSAGE_SENT,
      objectType: WebhookObjectTypeEnum.MESSAGE,
      payload: {
        object: messageWebhookMapper(message, command.subscriberId, {
          providerResponseId: message._id,
        }),
      },
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      environment: command.environment,
    });

    await this.sendWebhookMessage.execute({
      eventType: WebhookEventEnum.MESSAGE_DELIVERED,
      objectType: WebhookObjectTypeEnum.MESSAGE,
      payload: {
        object: messageWebhookMapper(message, command.subscriberId, {
          providerResponseId: message._id,
        }),
      },
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      environment: command.environment,
    });

    return {
      status: SendMessageStatus.SUCCESS,
    };
  }
}

/**
 * Copy-on-write: `step.template` can be the cached workflow's template object (in-memory LRU), so
 * the subscriber's compiled CTA must never be written into it in place — it would leak to the next
 * subscriber of that workflow.
 */
function withCompiledCta(
  template: MessageTemplateEntity,
  compiled: Pick<Awaited<ReturnType<CompileInAppTemplate['execute']>>, 'url' | 'ctaButtons'>
): MessageTemplateEntity {
  const { cta } = template;
  if (!cta?.data?.url && !cta?.action?.buttons) {
    return template;
  }

  return {
    ...template,
    cta: {
      ...cta,
      ...(cta.data?.url ? { data: { ...cta.data, url: compiled.url } } : {}),
      ...(cta.action?.buttons ? { action: { ...cta.action, buttons: compiled.ctaButtons } } : {}),
    },
  };
}
