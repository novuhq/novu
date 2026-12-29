import { arrayOf, defineRedactor, maskContactDetails, stepRawData } from '@novu/application-generic';
import { GetRequestResponseDto, TraceResponseDto } from './get-request.response.dto';
import { RequestLogResponseDtoRedactor } from './get-requests.response.dto.redactor';

/**
 * A trace's raw data is one hidden block with Subscriber details or Message content, and follows Payloads otherwise;
 * its title and message hide the email addresses and phone numbers a provider quotes, with Subscriber details; its
 * event and IDs stay.
 */
const TraceResponseDtoRedactor = defineRedactor<TraceResponseDto>(
  {
    id: 'visible',
    createdAt: 'visible',
    eventType: 'visible',
    title: maskContactDetails,
    message: maskContactDetails,
    rawData: stepRawData,
    status: 'visible',
    entityType: 'visible',
    entityId: 'visible',
    organizationId: 'visible',
    environmentId: 'visible',
    userId: 'visible',
    externalSubscriberId: 'visible',
    subscriberId: 'visible',
  },
  'TraceResponseDto'
);

export const GetRequestResponseDtoRedactor = defineRedactor<GetRequestResponseDto>(
  {
    request: RequestLogResponseDtoRedactor,
    traces: arrayOf(TraceResponseDtoRedactor),
  },
  'GetRequestResponseDto'
);
