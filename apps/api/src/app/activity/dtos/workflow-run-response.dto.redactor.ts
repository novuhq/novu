import { arrayOf, defineRedactor } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { DigestMetadataDtoRedactor } from '../../notifications/dtos/activities-response.dto.redactor';
import { stepDataJson } from '../shared/trigger-request.redaction';
import { GetWorkflowRunResponseDto, StepExecutionDetailDto, StepRunDto } from './workflow-run-response.dto';

const StepExecutionDetailDtoRedactor = defineRedactor<StepExecutionDetailDto>(
  {
    _id: 'visible',
    createdAt: 'visible',
    status: 'visible',
    detail: 'visible',
    providerId: 'visible',
    raw: stepDataJson(),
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
    errorMessage: 'visible',
    createdAt: 'visible',
    updatedAt: 'visible',
    executionDetails: arrayOf(StepExecutionDetailDtoRedactor),
    digest: DigestMetadataDtoRedactor,
    scheduleExtensionsCount: 'visible',
  },
  'StepRunDto'
);

/** A workflow run: its payload and overrides follow Payloads, each step's raw results and digested events too. */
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
