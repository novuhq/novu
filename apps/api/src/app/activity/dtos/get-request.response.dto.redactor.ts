import { arrayOf, defineRedactor } from '@novu/application-generic';
import { stepDataJson } from '../shared/trigger-request.redaction';
import { GetRequestResponseDto, TraceResponseDto } from './get-request.response.dto';
import { RequestLogResponseDtoRedactor } from './get-requests.response.dto.redactor';

/** A trace's raw data follows Payloads as step data; its event, title, message and IDs stay. */
const TraceResponseDtoRedactor = defineRedactor<TraceResponseDto>(
  {
    id: 'visible',
    createdAt: 'visible',
    eventType: 'visible',
    title: 'visible',
    message: 'visible',
    rawData: stepDataJson(),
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
