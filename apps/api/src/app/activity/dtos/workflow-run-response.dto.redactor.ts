import { arrayOf, defineRedactor, maskContactDetails } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { DigestMetadataDtoRedactor } from '../../notifications/dtos/activities-response.dto.redactor';
import { GetWorkflowRunResponseDto, StepExecutionDetailDto, StepRunDto } from './workflow-run-response.dto';

const StepExecutionDetailDtoRedactor = defineRedactor<StepExecutionDetailDto>(
  {
    _id: 'visible',
    createdAt: 'visible',
    status: 'visible',
    detail: maskContactDetails,
    providerId: 'visible',
    raw: { block: DataClassEnum.STEP_DATA, json: true },
    eventType: 'visible',
  },
  'StepExecutionDetailDto'
);

const StepRunDtoRedactor = defineRedactor<StepRunDto>(
  {
    stepRunId: 'visible',
    stepId: 'visible',
    stepType: 'visible',
    providerId: 'visible',
    status: 'visible',
    errorCode: 'visible',
    errorMessage: maskContactDetails,
    createdAt: 'visible',
    updatedAt: 'visible',
    executionDetails: arrayOf(StepExecutionDetailDtoRedactor),
    digest: DigestMetadataDtoRedactor,
    scheduleExtensionsCount: 'visible',
  },
  'StepRunDto'
);

/**
 * A workflow run: its payload and overrides follow Payloads, each step's raw results and digested events too. A step's
 * error and detail lines hide the email addresses and phone numbers a provider quotes, with Subscriber details.
 */
export const GetWorkflowRunResponseDtoRedactor = defineRedactor<GetWorkflowRunResponseDto>(
  {
    id: 'visible',
    workflowId: 'visible',
    workflowName: 'visible',
    organizationId: 'visible',
    environmentId: 'visible',
    internalSubscriberId: 'visible',
    subscriberId: 'visible',
    status: 'visible',
    deliveryLifecycleStatus: 'visible',
    deliveryLifecycleDetail: 'visible',
    triggerIdentifier: 'visible',
    transactionId: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
    severity: 'visible',
    critical: 'visible',
    contextKeys: 'visible',
    topics: 'visible',
    digestedWorkflowRunId: 'visible',
    steps: arrayOf(StepRunDtoRedactor),
    payload: { block: DataClassEnum.PAYLOAD },
    overrides: { block: DataClassEnum.PAYLOAD },
  },
  'GetWorkflowRunResponseDto'
);
