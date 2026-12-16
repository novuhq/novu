import { arrayOf, custom, defineRedactor, listOf } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { stepDataJson } from '../../activity/shared/step-data.rule';
import { redactTriggerRecipients } from '../../activity/shared/trigger-request.redaction';
import {
  ActivitiesResponseDto,
  ActivityNotificationExecutionDetailResponseDto,
  ActivityNotificationJobResponseDto,
  ActivityNotificationResponseDto,
  ActivityNotificationSubscriberResponseDto,
  DigestMetadataDto,
} from './activities-response.dto';

/** A digest's settings stay; the events it collected are trigger payloads. */
export const DigestMetadataDtoRedactor = defineRedactor<DigestMetadataDto>(
  {
    digestKey: 'visible',
    amount: 'visible',
    unit: 'visible',
    type: 'visible',
    events: { block: DataClassEnum.PAYLOAD },
    backoff: 'visible',
    backoffAmount: 'visible',
    backoffUnit: 'visible',
    updateMode: 'visible',
    timed: 'visible',
  },
  'DigestMetadataDto'
);

const ActivityNotificationSubscriberResponseDtoRedactor = defineRedactor<ActivityNotificationSubscriberResponseDto>(
  {
    _id: 'visible',
    subscriberId: 'visible',
    firstName: DataClassEnum.SUBSCRIBER_PROFILE,
    lastName: DataClassEnum.SUBSCRIBER_PROFILE,
    email: DataClassEnum.SUBSCRIBER_PROFILE,
    phone: DataClassEnum.SUBSCRIBER_PROFILE,
  },
  'ActivityNotificationSubscriberResponseDto'
);

const ActivityNotificationExecutionDetailResponseDtoRedactor =
  defineRedactor<ActivityNotificationExecutionDetailResponseDto>(
    {
      _id: 'visible',
      createdAt: 'visible',
      status: 'visible',
      detail: 'visible',
      isRetry: 'visible',
      isTest: 'visible',
      providerId: 'visible',
      raw: stepDataJson(),
      source: 'visible',
    },
    'ActivityNotificationExecutionDetailResponseDto'
  );

const ActivityNotificationJobResponseDtoRedactor = defineRedactor<ActivityNotificationJobResponseDto>(
  {
    _id: 'visible',
    type: 'visible',
    digest: DigestMetadataDtoRedactor,
    executionDetails: arrayOf(ActivityNotificationExecutionDetailResponseDtoRedactor),
    step: 'visible',
    overrides: { block: DataClassEnum.PAYLOAD },
    payload: { block: DataClassEnum.PAYLOAD },
    providerId: 'visible',
    status: 'visible',
    updatedAt: 'visible',
    scheduleExtensionsCount: 'visible',
  },
  'ActivityNotificationJobResponseDto'
);

/**
 * A run in the activity feed: the trigger payload, overrides, controls and each step's payload, raw results and
 * digested events follow Payloads; the subscriber's details and those of the recipient it was sent to follow
 * Subscriber details. IDs, the workflow and its steps, topics, status and timing stay. The note lists `to` itself
 * when any detail of the recipient was hidden.
 */
export const ActivityNotificationResponseDtoRedactor = defineRedactor<ActivityNotificationResponseDto>(
  {
    _id: 'visible',
    _environmentId: 'visible',
    _organizationId: 'visible',
    _subscriberId: 'visible',
    transactionId: 'visible',
    _templateId: 'visible',
    _digestedNotificationId: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
    channels: 'visible',
    subscriber: ActivityNotificationSubscriberResponseDtoRedactor,
    template: 'visible',
    jobs: arrayOf(ActivityNotificationJobResponseDtoRedactor),
    payload: { block: DataClassEnum.PAYLOAD },
    overrides: { block: DataClassEnum.PAYLOAD },
    tags: 'visible',
    controls: { block: DataClassEnum.PAYLOAD },
    to: custom(redactTriggerRecipients),
    topics: 'visible',
    severity: 'visible',
    critical: 'visible',
    contextKeys: 'visible',
  },
  'ActivityNotificationResponseDto'
);

export const ActivitiesResponseDtoRedactor = defineRedactor<ActivitiesResponseDto>(
  {
    hasMore: 'visible',
    data: listOf(ActivityNotificationResponseDtoRedactor),
    pageSize: 'visible',
    page: 'visible',
  },
  'ActivitiesResponseDto'
);
