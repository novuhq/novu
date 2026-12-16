import { arrayOf, defineRedactor, listOf } from '@novu/application-generic';
import {
  GetWorkflowRunsDto,
  GetWorkflowRunsResponseDto,
  WorkflowRunStepsDetailsDto,
} from './workflow-runs-response.dto';

const WorkflowRunStepsDetailsDtoRedactor = defineRedactor<WorkflowRunStepsDetailsDto>(
  {
    id: 'visible',
    stepRunId: 'visible',
    stepId: 'visible',
    stepType: 'visible',
    providerId: 'visible',
    status: 'visible',
  },
  'WorkflowRunStepsDetailsDto'
);

/** A run row: IDs, status and timing only, all visible; the subscriber shows by ID, never by name. */
const GetWorkflowRunsDtoRedactor = defineRedactor<GetWorkflowRunsDto>(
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
    steps: arrayOf(WorkflowRunStepsDetailsDtoRedactor),
  },
  'GetWorkflowRunsDto'
);

export const GetWorkflowRunsResponseDtoRedactor = defineRedactor<GetWorkflowRunsResponseDto>(
  {
    data: listOf(GetWorkflowRunsDtoRedactor),
    next: 'visible',
    previous: 'visible',
  },
  'GetWorkflowRunsResponseDto'
);
