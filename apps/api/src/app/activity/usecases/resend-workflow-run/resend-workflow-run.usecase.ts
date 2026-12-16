import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  JobRepository,
  NotificationEntity,
  NotificationRepository,
  NotificationTemplateRepository,
  SubscriberRepository,
} from '@novu/dal';
import {
  AddressingTypeEnum,
  ContextPayload,
  createSensitiveFieldMatcher,
  getFilteredFields,
  TriggerRequestCategoryEnum,
} from '@novu/shared';
import { TriggerEventResponseDto } from '../../../events/dtos';
import { ParseEventRequest, ParseEventRequestMulticastCommand } from '../../../events/usecases/parse-event-request';
import { ActivityRetentionService } from '../../../shared/services/activity-retention.service';
import { getRunOverrides } from '../../shared/run-overrides';
import { ResendWorkflowRunCommand } from './resend-workflow-run.command';

/**
 * Triggers a stored workflow run again, to the same subscriber with the same payload, overrides and context.
 * The run is read here rather than sent by the dashboard, because the dashboard may only hold the values Hide
 * replaced with ••••••, and resending those would deliver ••••••. For the same reason a run is refused once Filter
 * set its sensitive fields to `[filtered]` at its end; before that, its stored values are still the real ones.
 */
@Injectable()
export class ResendWorkflowRun {
  constructor(
    private notificationRepository: NotificationRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private subscriberRepository: SubscriberRepository,
    private jobRepository: JobRepository,
    private parseEventRequest: ParseEventRequest,
    private activityRetentionService: ActivityRetentionService
  ) {}

  async execute(command: ResendWorkflowRunCommand): Promise<TriggerEventResponseDto> {
    const notification: Pick<
      NotificationEntity,
      | '_templateId'
      | '_subscriberId'
      | 'transactionId'
      | 'payload'
      | 'overrides'
      | 'contextKeys'
      | 'createdAt'
      | 'sensitiveFields'
    > | null = await this.notificationRepository.findOne(
      {
        _id: command.workflowRunId,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      '_templateId _subscriberId transactionId payload overrides contextKeys createdAt sensitiveFields'
    );

    if (!notification) {
      throw new NotFoundException('Workflow run not found');
    }

    if (notification.createdAt) {
      await this.activityRetentionService.assertWithinRetention({
        organizationId: command.organizationId,
        createdAt: new Date(notification.createdAt),
      });
    }

    if (holdsFilteredValues(notification)) {
      throw new ConflictException("Sensitive values were filtered, so this run can't be resent.");
    }

    const [workflow, subscriber, overrides] = await Promise.all([
      this.notificationTemplateRepository.findOne(
        { _id: notification._templateId, _environmentId: command.environmentId },
        '_id active payloadSchema validatePayload triggers steps._id'
      ),
      this.subscriberRepository.findOne(
        { _id: notification._subscriberId, _environmentId: command.environmentId },
        'subscriberId'
      ),
      getRunOverrides(this.jobRepository, {
        notificationOverrides: notification.overrides,
        transactionId: notification.transactionId,
        environmentId: command.environmentId,
      }),
    ]);

    if (!workflow) {
      throw new NotFoundException('The workflow of this run no longer exists');
    }

    if (!subscriber) {
      throw new NotFoundException('The subscriber of this run no longer exists');
    }

    const payload = notification.payload ?? {};

    return this.parseEventRequest.execute(
      ParseEventRequestMulticastCommand.create({
        userId: command.userId,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        identifier: workflow.triggers[0].identifier,
        workflow,
        to: subscriber.subscriberId,
        // `__resent_*` link the new run to the one it repeats; `__source` keeps the run's own, else the dashboard.
        payload: {
          ...payload,
          __resent_transaction_id: notification.transactionId,
          __resent_at: new Date().toISOString(),
          __source: payload.__source ?? 'dashboard',
        },
        overrides,
        context: contextKeysToContextPayload(notification.contextKeys),
        addressingType: AddressingTypeEnum.MULTICAST,
        requestCategory: TriggerRequestCategoryEnum.SINGLE,
        requestId: command.requestId,
      })
    );
  }
}

/**
 * Whether Filter set any of the run's sensitive fields to `[filtered]` when the run ended. A run without a list was
 * never filtered, whatever its values read.
 */
function holdsFilteredValues({
  payload,
  overrides,
  sensitiveFields,
}: Pick<NotificationEntity, 'payload' | 'overrides' | 'sensitiveFields'>): boolean {
  if (!sensitiveFields?.length) {
    return false;
  }

  const matcher = createSensitiveFieldMatcher(sensitiveFields);

  // Each one on its own, as Filter replaced them: a word such as `payload` would otherwise match the wrapping key.
  return [payload, overrides].some((value) => getFilteredFields(value, matcher).length > 0);
}

/** Rebuilds the trigger context from the run's `type:id` keys; the context data is not stored on the run. */
function contextKeysToContextPayload(contextKeys: string[] | undefined): ContextPayload | undefined {
  if (!contextKeys?.length) {
    return undefined;
  }

  const payload: ContextPayload = {};

  for (const key of contextKeys) {
    const [type, ...idParts] = key.split(':');
    const id = idParts.join(':');

    if (!type || !id) {
      continue;
    }

    payload[type] = id;
  }

  return Object.keys(payload).length > 0 ? payload : undefined;
}
