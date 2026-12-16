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
  blocksResend,
  ContextPayload,
  FILTERED_RESEND_MESSAGE,
  TriggerRequestCategoryEnum,
} from '@novu/shared';
import { TriggerEventResponseDto } from '../../../events/dtos';
import { ParseEventRequest, ParseEventRequestMulticastCommand } from '../../../events/usecases/parse-event-request';
import { ActivityRetentionService } from '../../../shared/services/activity-retention.service';
import { getRunFilteredNote } from '../../../shared/utils/filtered-fields';
import { getRunOverrides } from '../../shared/run-overrides';
import { ResendWorkflowRunCommand } from './resend-workflow-run.command';

/**
 * Triggers a stored workflow run again, to the same subscriber with the same payload, overrides and context.
 * The run is read here rather than sent by the dashboard, because the dashboard may only hold the values Hide
 * replaced with ••••••, and resending those would deliver ••••••. For the same reason a run is refused with a 409
 * once Filter set a sensitive field of its payload or overrides to `[filtered]` at its end (`blocksResend`); before
 * that, its stored values are still the real ones. The 409 says what the dashboard's disabled Resend button says, and
 * both decide with `blocksResend`, so the toast and the tooltip match.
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

    /*
     * The run's note as the Activity feed computes it, read with the dashboard's rule. A run without a list was never
     * filtered, whatever its values read. Its jobs aren't read: `blocksResend` reads only the payload and overrides,
     * whose filtered values are found on the notification alone.
     */
    if (blocksResend(getRunFilteredNote(notification)?.filtered)) {
      throw new ConflictException(FILTERED_RESEND_MESSAGE);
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
