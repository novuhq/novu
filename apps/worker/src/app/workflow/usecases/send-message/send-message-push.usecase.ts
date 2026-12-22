import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  buildSubscriberKey,
  CompileTemplate,
  CompileTemplateCommand,
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  DetailEnum,
  FeatureFlagsService,
  GetNovuProviderCredentials,
  InstrumentUsecase,
  type IntegrationSelectionResult,
  InvalidateCacheService,
  IPushHandler,
  messageWebhookMapper,
  PushFactory,
  SelectIntegration,
  SelectVariant,
  SendWebhookMessage,
} from '@novu/application-generic';
import {
  IntegrationEntity,
  JobEntity,
  MessageEntity,
  MessageRepository,
  SubscriberEntity,
  SubscriberRepository,
} from '@novu/dal';
import { PushOutput } from '@novu/framework/internal';
import {
  ChannelTypeEnum,
  DeliveryLifecycleDetail,
  DeliveryLifecycleStatusEnum,
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  FeatureFlagsKeysEnum,
  IChannelSettings,
  InboxCountTypeEnum,
  ProvidersIdEnum,
  PushProviderIdEnum,
  safeJsonStringify,
  WebhookEventEnum,
  WebhookObjectTypeEnum,
} from '@novu/shared';
import { IPushOptions } from '@novu/stateless';
import { addBreadcrumb } from '@sentry/node';
import { PlatformException } from '../../../shared/utils';
import {
  getIntegrationOverrideIdentifiers,
  isFcmBroadcastRoutingOverride,
  type ResolvedPushRoute,
  resolvePushRoute,
} from './fcm-routing-overrides';
import { SendMessageBase } from './send-message.base';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { SendMessageResult, SendMessageStatus } from './send-message-type.usecase';

const LOG_CONTEXT = 'SendMessagePush';

export const SUBSCRIBER_ERROR_PATTERNS: string[] = [
  'NotRegistered',
  'InvalidRegistration',
  'registration-token-not-registered',
  'invalid-registration-token',
  'Device unregistered',
  'MismatchSenderId',
  'Unregistered',
  'BadDeviceToken',
  'DeviceTokenNotForTopic',
  'ExpiredPushToken',
  'InvalidProviderToken',
  'Requested entity was not found',
  'SenderId mismatch',
  'Make sure you have provided a server key as directed by the Expo FCM documentation',
  'is not a valid Expo push token',
  'The registration token is not a valid FCM registration token',
];

export function isSubscriberError(errorMessage: string): boolean {
  return SUBSCRIBER_ERROR_PATTERNS.some((pattern) => errorMessage.includes(pattern));
}

/** A provider's error message without the device token APNs and Expo write into it. */
export function maskDeviceToken(errorMessage: string, deviceToken: string | undefined): string {
  return deviceToken ? errorMessage.split(deviceToken).join('[device token]') : errorMessage;
}

/** Safe for Axios / Node errors that may contain circular socket references. */
export function serializePushProviderError(error: unknown): string {
  const serialized = safeJsonStringify(error);

  if (error instanceof Error) {
    // `message` and `name` are non-enumerable, so JSON drops them whenever the error has other own fields (e.g. `code`).
    const parsed = JSON.parse(serialized);

    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return JSON.stringify({ name: error.name, message: error.message, ...parsed });
    }
  }

  if (serialized !== '{}') {
    return serialized;
  }

  return JSON.stringify({ message: String(error ?? '') });
}

interface AndroidPushOverrides {
  notification?: Record<string, unknown>;
  [key: string]: unknown;
}

interface ApnsPushOverrides {
  payload?: {
    aps?: Record<string, unknown>;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

interface PushChannelTarget {
  channel: IChannelSettings;
  selection?: IntegrationSelectionResult;
  route?: ResolvedPushRoute;
}

@Injectable()
export class SendMessagePush extends SendMessageBase {
  channelType = ChannelTypeEnum.PUSH;
  private pushProviderIds: PushProviderIdEnum[] = Object.values(PushProviderIdEnum);

  constructor(
    protected subscriberRepository: SubscriberRepository,
    protected messageRepository: MessageRepository,
    protected createExecutionDetails: CreateExecutionDetails,
    private compileTemplate: CompileTemplate,
    protected selectIntegration: SelectIntegration,
    protected getNovuProviderCredentials: GetNovuProviderCredentials,
    protected selectVariant: SelectVariant,
    protected moduleRef: ModuleRef,
    private sendWebhookMessage: SendWebhookMessage,
    private invalidateCache: InvalidateCacheService,
    private featureFlagsService: FeatureFlagsService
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
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Existing channel orchestration is outside this change.
  public async execute(command: SendMessageChannelCommand): Promise<SendMessageResult> {
    addBreadcrumb({
      message: 'Sending Push',
    });

    const { step } = command;
    const { subscriber, step: stepData } = command.compileContext;

    const template = await this.processVariants(command);

    if (template) {
      step.template = template;
    }

    const data = this.getCompilePayload(command.compileContext);
    let content = '';
    let title = '';

    try {
      if (!command.bridgeData) {
        // Bridge output is already rendered (and translated), so translations are only loaded here.
        const i18nInstance = await this.initiateTranslations(
          command.environmentId,
          command.organizationId,
          subscriber.locale
        );
        content = await this.compileTemplate.execute(
          CompileTemplateCommand.create({
            context: { organizationId: command.organizationId, source: 'runtime' },
            template: step.template?.content as string,
            data,
          }),
          i18nInstance
        );

        title = await this.compileTemplate.execute(
          CompileTemplateCommand.create({
            context: { organizationId: command.organizationId, source: 'runtime' },
            template: step.template?.title as string,
            data,
          }),
          i18nInstance
        );
      }
    } catch (e) {
      await this.sendErrorHandlebars(command.job, e.message);

      return {
        status: SendMessageStatus.FAILED,
        errorMessage: DetailEnum.MESSAGE_CONTENT_NOT_GENERATED,
      };
    }

    const pushChannels =
      subscriber.channels?.filter((chan) => this.pushProviderIds.includes(chan.providerId as PushProviderIdEnum)) || [];

    const allPushChannels = await this.resolvePushChannelTargets(pushChannels, command);

    if (!allPushChannels.length) {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.SUBSCRIBER_NO_ACTIVE_CHANNEL,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.WARNING,
          isTest: false,
          isRetry: false,
        })
      );

      return {
        status: SendMessageStatus.SKIPPED,
        deliveryLifecycleState: {
          status: DeliveryLifecycleStatusEnum.SKIPPED,
          detail: DeliveryLifecycleDetail.USER_MISSING_PUSH_TOKEN,
        },
      };
    }

    const messagePayload = { ...command.payload };
    delete messagePayload.attachments;

    let status: SendMessageResult['status'] = SendMessageStatus.FAILED;
    for (const { channel, selection, route } of allPushChannels) {
      const { deviceTokens } = channel.credentials || {};
      const noDeviceTokensAndNoOverrides = this.channelMissingDeviceTokens(channel) && !route?.credentials;

      if (noDeviceTokensAndNoOverrides) {
        await this.createExecutionDetails.execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
            detail: DetailEnum.PUSH_MISSING_DEVICE_TOKENS,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.FAILED,
            isTest: false,
            isRetry: false,
            providerId: channel.providerId,
            raw: JSON.stringify(channel),
          })
        );

        if (status !== SendMessageStatus.SUCCESS) {
          status = SendMessageStatus.SKIPPED;
        }
      }

      // We avoid to send a message if subscriber has not an integration or if the subscriber has no device tokens for said integration
      if (noDeviceTokensAndNoOverrides || !selection || !route) {
        continue;
      }

      const { integration } = selection;
      let overrides: Record<string, unknown> = command.overrides[integration.providerId] || {};
      const target = (overrides as { deviceTokens?: string[] }).deviceTokens || deviceTokens;

      await this.recordSelectedIntegration(command.job, selection);

      const isPushUnreadCountEnabled = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_PUSH_UNREAD_COUNT_ENABLED,
        defaultValue: false,
        organization: { _id: command.organizationId },
        user: { _id: command.userId },
        environment: { _id: command.environmentId },
      });

      const inboxCountType = integration?.configurations?.inboxCount;
      if (isPushUnreadCountEnabled && inboxCountType && inboxCountType !== InboxCountTypeEnum.NONE) {
        overrides = await this.updateOverridesWithInboxUnreadCount(command, overrides, subscriber, inboxCountType);
      }

      /**
       * A claimed routing override is the destination, so this channel sends once with a dummy
       * target — stored device tokens are never addressed. Recorded tokens are only those the
       * override actually targets (empty for token/topic/condition).
       */
      const targetDeviceTokens = route.credentials ? [''] : target || [];
      const recordedDeviceTokens = route.credentials ? route.credentials.deviceTokens : target;

      for (const deviceToken of targetDeviceTokens) {
        const message = await this.createMessage({
          command,
          integration,
          title,
          content,
          deviceTokens: recordedDeviceTokens,
          overrides,
        });

        const result = await this.sendMessage(
          command,
          message,
          subscriber,
          integration,
          deviceToken,
          title,
          content,
          overrides,
          stepData,
          route.bridgeProviderData
        );

        this.messageRepository.update(
          { _id: message._id, _environmentId: command.environmentId },
          {
            identifier: message._id,
          }
        );

        if (result.success) {
          status = SendMessageStatus.SUCCESS;
        } else {
          const errorMessage = result.error.message || result.error.toString();
          const logMethod = isSubscriberError(errorMessage) ? 'debug' : 'error';
          Logger[logMethod](
            { jobId: command.jobId },
            `Error sending push notification for jobId ${command.jobId} ${maskDeviceToken(errorMessage, deviceToken)}`,
            LOG_CONTEXT
          );
        }
      }
    }

    if (status === 'skipped') {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.PUSH_SOME_CHANNELS_SKIPPED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.WARNING,
          isTest: false,
          isRetry: false,
        })
      );

      return {
        status: SendMessageStatus.SKIPPED,
        deliveryLifecycleState: {
          status: DeliveryLifecycleStatusEnum.SKIPPED,
          detail: DeliveryLifecycleDetail.USER_MISSING_PUSH_TOKEN,
        },
      };
    } else if (status === 'failed') {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          detail: DetailEnum.NOTIFICATION_ERROR,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
        })
      );

      return {
        status,
        errorMessage: DetailEnum.NOTIFICATION_ERROR,
      };
    }

    return {
      status,
    };
  }

  private async updateOverridesWithInboxUnreadCount(
    command: SendMessageChannelCommand,
    overrides: Record<string, unknown>,
    subscriber: SubscriberEntity,
    inboxCountType: InboxCountTypeEnum
  ): Promise<Record<string, unknown>> {
    const filter =
      inboxCountType === InboxCountTypeEnum.UNREAD ? { read: false, snoozed: false } : { seen: false, snoozed: false };

    const inboxUnreadCount = await this.messageRepository.getCount(
      command.environmentId,
      subscriber._id,
      ChannelTypeEnum.IN_APP,
      filter,
      { limit: 99 },
      command.contextKeys
    );

    const androidOverrides = (overrides.android as AndroidPushOverrides) ?? {};
    const apnsOverrides = (overrides.apns as ApnsPushOverrides) ?? {};

    return {
      ...overrides,
      android: {
        ...androidOverrides,
        notification: {
          notificationCount: inboxUnreadCount,
          ...androidOverrides.notification,
        },
      },
      apns: {
        ...apnsOverrides,
        payload: {
          ...apnsOverrides?.payload,
          aps: {
            badge: inboxUnreadCount,
            ...apnsOverrides?.payload?.aps,
          },
        },
      },
    };
  }

  private channelMissingDeviceTokens(channel: IChannelSettings): boolean {
    const { deviceTokens } = channel.credentials || {};

    return !deviceTokens || (Array.isArray(deviceTokens) && deviceTokens.length === 0);
  }

  /**
   * A provider-wide routing override (trigger, step or bridge provider layer) is sent through the
   * integration `selectIntegration` picks. A subscriber integration keeps its own send only while its
   * `__nvIntegrationOverrides__` entry wins the routing. A subscriber without a usable channel for the
   * provider falls back to the selected integration, which sends if its own entry sets a destination.
   */
  private async resolvePushChannelTargets(
    pushChannels: IChannelSettings[],
    command: SendMessageChannelCommand
  ): Promise<PushChannelTarget[]> {
    const providerRoutes = new Map(
      this.pushProviderIds.map((providerId) => [providerId, resolvePushRoute(command, providerId)])
    );
    const targets: PushChannelTarget[] = [];

    for (const channel of pushChannels) {
      const providerId = channel.providerId as PushProviderIdEnum;
      const selection = await this.getSubscriberIntegration(channel, command);
      const route = selection && resolvePushRoute(command, providerId, selection.integration.identifier);
      const target = { channel, selection, route };

      if (this.keepSubscriberTarget(target, providerRoutes.get(providerId))) {
        targets.push(target);
      }
    }

    const usedIdentifiers = new Set(targets.flatMap((target) => target.selection?.integration.identifier ?? []));

    for (const [providerId, providerRoute] of providerRoutes) {
      const providerTargets = targets.filter((target) => target.channel.providerId === providerId && target.route);
      const needsProviderSend =
        providerRoute.credentials && providerTargets.every((target) => target.route?.isIntegrationScoped);
      const hasUsableTarget = providerTargets.some(
        (target) => target.route?.credentials || !this.channelMissingDeviceTokens(target.channel)
      );
      const needsIntegrationSend =
        !hasUsableTarget &&
        getIntegrationOverrideIdentifiers(command, providerId).some(
          (identifier) => resolvePushRoute(command, providerId, identifier).isIntegrationScoped
        );

      if (!needsProviderSend && !needsIntegrationSend) {
        continue;
      }

      const target = await this.selectOverrideTarget(command, providerId);
      const selectedIdentifier = target?.selection?.integration.identifier;

      if (target && selectedIdentifier && !usedIdentifiers.has(selectedIdentifier)) {
        targets.push(target);
      }
    }

    return targets;
  }

  /**
   * Under a provider-wide destination, a broadcast replaces the whole provider fan-out, while
   * token/tokens keep one send per populated channel and drop the token-less ones.
   */
  private keepSubscriberTarget(target: PushChannelTarget, providerRoute: ResolvedPushRoute | undefined): boolean {
    if (!providerRoute?.credentials || target.route?.isIntegrationScoped) {
      return true;
    }

    return (
      !isFcmBroadcastRoutingOverride(providerRoute.bridgeProviderData) &&
      !this.channelMissingDeviceTokens(target.channel)
    );
  }

  private async selectOverrideTarget(
    command: SendMessageChannelCommand,
    providerId: PushProviderIdEnum
  ): Promise<PushChannelTarget | undefined> {
    const selection = await this.getIntegration({
      organizationId: command.organizationId,
      environmentId: command.environmentId,
      channelType: ChannelTypeEnum.PUSH,
      providerId,
      userId: command.userId,
      filterData: this.getIntegrationFilterData(command),
    });

    if (!selection) {
      return undefined;
    }

    const route = resolvePushRoute(command, providerId, selection.integration.identifier);

    if (!route.credentials) {
      return undefined;
    }

    return {
      channel: { _integrationId: selection.integration._id, providerId, credentials: route.credentials },
      selection,
      route,
    };
  }

  private async getSubscriberIntegration(
    channel: IChannelSettings,
    command: SendMessageChannelCommand
  ): Promise<IntegrationSelectionResult | undefined> {
    try {
      const selection = await this.getIntegration({
        id: channel._integrationId,
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        channelType: ChannelTypeEnum.PUSH,
        providerId: channel.providerId,
        userId: command.userId,
        filterData: this.getIntegrationFilterData(command),
      });

      if (!selection) {
        await this.createExecutionDetailsError(DetailEnum.SUBSCRIBER_NO_ACTIVE_INTEGRATION, command.job);
      }

      return selection;
    } catch (error) {
      Logger.error(
        { jobId: command.jobId },
        `Unexpected error while processing channel for jobId ${command.jobId} ${error.message || error.toString()}`,
        LOG_CONTEXT
      );

      return undefined;
    }
  }

  private async createExecutionDetailsError(
    detail: DetailEnum,
    job: JobEntity,
    contextData?: {
      messageId?: string;
      providerId?: ProvidersIdEnum;
      raw?: string;
    }
  ): Promise<void> {
    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
        detail,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.FAILED,
        isTest: false,
        isRetry: false,
        ...(contextData?.providerId && { providerId: contextData.providerId }),
        ...(contextData?.messageId && { messageId: contextData.messageId }),
        ...(contextData?.raw && { raw: contextData.raw }),
      })
    );
  }

  private async sendMessage(
    command: SendMessageChannelCommand,
    message: MessageEntity,
    subscriber: IPushOptions['subscriber'],
    integration: IntegrationEntity,
    deviceToken: string,
    title: string,
    content: string,
    overrides: object,
    step: IPushOptions['step'],
    bridgeProviderData: Record<string, unknown>
  ): Promise<{ success: false; error: Error } | { success: true; error: undefined }> {
    let pushHandler: IPushHandler | undefined;

    try {
      Logger.log(
        { jobId: command.jobId, messageId: message._id, providerId: integration.providerId },
        `Sending push notification for jobId ${command.jobId}`,
        LOG_CONTEXT
      );
      pushHandler = this.getIntegrationHandler(integration);
      const bridgeOutputs = command.bridgeData?.outputs;

      Logger.debug(
        { jobId: command.jobId, messageId: message._id, providerId: integration.providerId },
        `Push handler obtained for jobId ${command.jobId}`,
        LOG_CONTEXT
      );

      const result = await pushHandler.send({
        target: [deviceToken],
        title: (bridgeOutputs as PushOutput)?.subject || title,
        content: (bridgeOutputs as PushOutput)?.body || content,
        payload: { ...command.payload, __nvMessageId: message._id },
        messageId: message._id,
        overrides,
        subscriber,
        step,
        bridgeProviderData,
      });

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          messageId: message._id,
          detail: DetailEnum.MESSAGE_SENT,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.SUCCESS,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({ providerId: integration.providerId, result, deviceToken }),
        })
      );

      await this.sendWebhookMessage.execute({
        eventType: WebhookEventEnum.MESSAGE_SENT,
        objectType: WebhookObjectTypeEnum.MESSAGE,
        payload: {
          object: messageWebhookMapper(message, command.subscriberId, {
            providerResponseId: result.id,
            deviceToken,
          }),
        },
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        environment: command.environment,
      });

      return { success: true, error: undefined };
    } catch (e) {
      const reason = maskDeviceToken(String(e?.message || e), deviceToken);

      Logger.log(
        {
          jobId: command.jobId,
          providerId: integration.providerId,
          errorName: e?.name,
          errorCode: e?.code,
        },
        `Failed push delivery for jobId ${command.jobId} ${reason}`,
        LOG_CONTEXT
      );

      await this.sendErrorStatus(
        message,
        'error',
        'unexpected_push_error',
        e.message || e.name || 'Un-expect Push provider error',
        command,
        e
      );

      const raw = serializePushProviderError(e);

      try {
        await this.createExecutionDetailsError(DetailEnum.PROVIDER_ERROR, command.job, {
          messageId: message._id,
          raw,
        });
      } catch (err) {
        Logger.error(
          { jobId: command.jobId },
          `Error sending provider error for jobId ${command.jobId} ${err.message || err.toString()}`,
          LOG_CONTEXT
        );
      }

      try {
        // Reuse the send's handler: building another one re-creates the provider client (a Firebase app for FCM).
        const handler = pushHandler ?? this.getIntegrationHandler(integration);
        const isTokenInvalid = handler?.isTokenInvalid?.(e.message || e.toString());

        if (isTokenInvalid) {
          Logger.log(
            { jobId: command.jobId, deviceToken, providerId: integration.providerId },
            `Invalid device token detected for jobId ${command.jobId}, removing token from subscriber`,
            LOG_CONTEXT
          );

          await this.removeInvalidDeviceToken(
            command._subscriberId,
            deviceToken,
            integration._id,
            command,
            e.message || e.toString(),
            message._id
          );
        }

        await this.sendWebhookMessage.execute({
          eventType: WebhookEventEnum.MESSAGE_FAILED,
          objectType: WebhookObjectTypeEnum.MESSAGE,
          payload: {
            object: messageWebhookMapper(message, command.subscriberId),
            error: {
              push: {
                reason: isTokenInvalid ? 'token_invalid' : 'generic_error',
                deviceToken: deviceToken,
              },
              message: e.message || e.name || 'Error while sending push with provider',
            },
          },
          organizationId: command.organizationId,
          environmentId: command.environmentId,
          environment: command.environment,
        });
      } catch (err) {
        Logger.error(
          { jobId: command.jobId },
          `Error sending webhook message for jobId ${command.jobId} ${err.message || err.toString()}`,
          LOG_CONTEXT
        );
      }

      return { success: false, error: e };
    }
  }

  private async createMessage({
    command,
    integration,
    title,
    content,
    deviceTokens,
    overrides,
  }: {
    command: SendMessageChannelCommand;
    integration: IntegrationEntity;
    title: string;
    content: string;
    deviceTokens?: string[];
    overrides: object;
  }): Promise<MessageEntity> {
    const message = await this.messageRepository.create({
      _notificationId: command.notificationId,
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      _subscriberId: command._subscriberId,
      _templateId: command._templateId,
      _messageTemplateId: command.step?.template?._id,
      channel: ChannelTypeEnum.PUSH,
      transactionId: command.transactionId,
      deviceTokens,
      content: this.storeContent() ? content : null,
      title,
      payload: this.payloadToPersist(command, command.payload) as never,
      overrides: this.filterSensitiveFieldsToPersist(command, overrides) as never,
      providerId: integration.providerId,
      templateIdentifier: command.identifier,
      stepId: command.step?.stepId,
      _jobId: command.jobId,
      tags: command.tags,
      severity: command.severity,
      contextKeys: command.contextKeys,
    });

    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
        detail: DetailEnum.MESSAGE_CREATED,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.PENDING,
        messageId: message._id,
        isTest: false,
        isRetry: false,
        raw: JSON.stringify({
          providerId: integration.providerId,
          content: this.storeContent() ? JSON.stringify(content) : null,
        }),
      })
    );

    return message;
  }

  private getIntegrationHandler(integration: IntegrationEntity): IPushHandler {
    const pushFactory = new PushFactory();
    const pushHandler = pushFactory.getHandler(integration);

    if (!pushHandler) {
      const message = `Push handler for provider ${integration.providerId} is  not found`;
      throw new PlatformException(message);
    }

    return pushHandler;
  }

  private async removeInvalidDeviceToken(
    subscriberId: string,
    deviceToken: string,
    integrationId: string,
    command: SendMessageChannelCommand,
    providerErrorMessage: string,
    messageId: string
  ): Promise<void> {
    // Refuse non-strings so `$pull` never receives Mongo query-operator objects.
    if (typeof deviceToken !== 'string' || deviceToken.length === 0) {
      return;
    }

    try {
      await this.subscriberRepository.update(
        {
          _environmentId: command.environmentId,
          _id: subscriberId,
          'channels._integrationId': integrationId,
        },
        {
          $pull: {
            'channels.$.credentials.deviceTokens': deviceToken,
          },
        }
      );

      await this.invalidateCache.invalidateByKey({
        key: buildSubscriberKey({
          subscriberId: command.subscriberId,
          _environmentId: command.environmentId,
        }),
      });

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(command.job),
          messageId,
          detail: DetailEnum.PUSH_INVALID_TOKEN_REMOVED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.SUCCESS,
          isTest: false,
          isRetry: false,
          raw: JSON.stringify({
            deviceToken,
            providerError: providerErrorMessage,
          }),
        })
      );

      Logger.log(
        {
          subscriberId: command.subscriberId,
          deviceToken,
          integrationId,
        },
        `Successfully removed invalid device token from subscriber`,
        LOG_CONTEXT
      );
    } catch (error) {
      Logger.error(
        {
          subscriberId: command.subscriberId,
          deviceToken,
          integrationId,
          error: error.message,
        },
        `Failed to remove invalid device token from subscriber: ${error.message}`,
        LOG_CONTEXT
      );
    }
  }
}
