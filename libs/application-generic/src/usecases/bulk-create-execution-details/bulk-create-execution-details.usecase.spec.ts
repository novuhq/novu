import { ExecutionDetailsSourceEnum, ExecutionDetailsStatusEnum, FILTERED_VALUE, StepTypeEnum } from '@novu/shared';
import { CreateExecutionDetailsCommand, DetailEnum } from '../create-execution-details';
import { BulkCreateExecutionDetailsCommand } from './bulk-create-execution-details.command';
import { BulkCreateExecutionDetails } from './bulk-create-execution-details.usecase';

const LOGIN_LINK = 'https://novu.co/login?token=abc';

function buildDetail(sensitiveFields?: string[]): CreateExecutionDetailsCommand {
  return CreateExecutionDetailsCommand.create({
    organizationId: 'organization-id',
    environmentId: 'environment-id',
    subscriberId: 'subscriber-id',
    _subscriberId: 'subscriber-db-id',
    jobId: 'job-id',
    notificationId: 'notification-id',
    transactionId: 'transaction-id',
    channel: StepTypeEnum.EMAIL,
    detail: DetailEnum.MESSAGE_DELIVERED,
    source: ExecutionDetailsSourceEnum.WEBHOOK,
    status: ExecutionDetailsStatusEnum.SUCCESS,
    isTest: false,
    isRetry: false,
    workflowRunIdentifier: 'workflow-identifier',
    raw: JSON.stringify({ loginLink: LOGIN_LINK }),
    sensitiveFields,
  });
}

describe('BulkCreateExecutionDetails', () => {
  it("stores each detail's raw with its run's sensitive fields filtered, and never the list itself", async () => {
    const executionDetailsRepository = { insertMany: vi.fn().mockResolvedValue(undefined) };
    const useCase = new BulkCreateExecutionDetails(executionDetailsRepository as never);

    await useCase.execute(
      BulkCreateExecutionDetailsCommand.create({
        organizationId: 'organization-id',
        environmentId: 'environment-id',
        subscriberId: 'subscriber-id',
        details: [buildDetail(['loginLink']), buildDetail()],
      })
    );

    const [[filtered, unfiltered]] = executionDetailsRepository.insertMany.mock.calls[0];
    expect(JSON.parse(filtered.raw)).toEqual({ loginLink: FILTERED_VALUE });
    expect(filtered).not.toHaveProperty('sensitiveFields');
    expect(JSON.parse(unfiltered.raw)).toEqual({ loginLink: LOGIN_LINK });
  });
});
