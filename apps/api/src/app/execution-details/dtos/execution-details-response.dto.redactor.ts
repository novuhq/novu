import { defineRedactor, maskContactDetails, stepRawData } from '@novu/application-generic';
import { ExecutionDetailsWithRawResponseDto } from './execution-details-response.dto';

/** The route returns the stored record, with its document version. */
type StoredExecutionDetailFields = { __v?: number };

/**
 * The raw data is one hidden block with Subscriber details or Message content, and follows Payloads otherwise; the
 * detail line hides the email addresses and phone numbers a provider quotes, with Subscriber details; IDs and status
 * stay.
 */
export const ExecutionDetailsWithRawResponseDtoRedactor = defineRedactor<
  ExecutionDetailsWithRawResponseDto,
  StoredExecutionDetailFields
>(
  {
    _id: 'visible',
    _organizationId: 'visible',
    _jobId: 'visible',
    _environmentId: 'visible',
    _notificationId: 'visible',
    _notificationTemplateId: 'visible',
    _subscriberId: 'visible',
    _messageId: 'visible',
    providerId: 'visible',
    transactionId: 'visible',
    channel: 'visible',
    detail: maskContactDetails,
    source: 'visible',
    status: 'visible',
    isTest: 'visible',
    isRetry: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
    webhookStatus: 'visible',
    __v: 'visible',
    raw: stepRawData,
  },
  'ExecutionDetailsWithRawResponseDto'
);
