import { ConflictException } from '@nestjs/common';
import { NotificationFeedItemEntity } from '@novu/dal';
import { blocksResend, FILTERED_VALUE, StepTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { mapFeedItemToDto } from '../../../notifications/usecases/get-activity-feed/map-feed-item-to.dto';
import { ResendWorkflowRunCommand } from './resend-workflow-run.command';
import { ResendWorkflowRun } from './resend-workflow-run.usecase';

type StoredRun = {
  payload?: Record<string, unknown>;
  overrides?: Record<string, unknown>;
  sensitiveFields?: string[];
};

describe('ResendWorkflowRun', () => {
  const command = Object.assign(new ResendWorkflowRunCommand(), {
    workflowRunId: 'aaaaaaaaaaaaaaaaaaaaaaa1',
    environmentId: 'environment-id',
    organizationId: 'organization-id',
    userId: 'user-id',
    requestId: 'request-id',
  });

  function createUsecase(run: StoredRun) {
    const parseEventRequest = { execute: sinon.stub().resolves({ acknowledged: true }) };
    const usecase = new ResendWorkflowRun(
      {
        findOne: sinon.stub().resolves({
          _templateId: 'workflow-id',
          _subscriberId: 'subscriber-id',
          transactionId: 'txn-1',
          ...run,
        }),
      } as never,
      { findOne: sinon.stub().resolves({ _id: 'workflow-id', triggers: [{ identifier: 'welcome' }] }) } as never,
      { findOne: sinon.stub().resolves({ subscriberId: 'sub-1' }) } as never,
      { find: sinon.stub().resolves([]) } as never,
      parseEventRequest as never,
      { assertWithinRetention: sinon.stub().resolves() } as never
    );

    return { usecase, parseEventRequest };
  }

  /** Whether the Activity feed disables Resend for the run, read from the note it returns for it. */
  function feedBlocksResend(run: StoredRun, jobs: unknown[] = []): boolean {
    const dto = mapFeedItemToDto({ _id: command.workflowRunId, ...run, jobs } as unknown as NotificationFeedItemEntity);

    return blocksResend(dto.redaction?.filtered);
  }

  it('refuses a run whose payload Filter replaced, as the Activity feed does', async () => {
    const run = { payload: { otp: FILTERED_VALUE, name: 'Ada' }, sensitiveFields: ['otp'] };
    const { usecase, parseEventRequest } = createUsecase(run);

    const error = await usecase.execute(command).catch((caught: unknown) => caught);

    expect(error).to.be.instanceOf(ConflictException);
    expect((error as ConflictException).message).to.equal('Can’t resend. Sensitive values were filtered.');
    expect(feedBlocksResend(run)).to.equal(true);
    sinon.assert.notCalled(parseEventRequest.execute);
  });

  it('refuses a run whose overrides Filter replaced, as the Activity feed does', async () => {
    const run = {
      payload: { name: 'Ada' },
      overrides: { email: { apiKey: FILTERED_VALUE } },
      sensitiveFields: ['apiKey'],
    };
    const { usecase } = createUsecase(run);

    const error = await usecase.execute(command).catch((caught: unknown) => caught);

    expect(error).to.be.instanceOf(ConflictException);
    expect(feedBlocksResend(run)).to.equal(true);
  });

  it('resends a digest owner whose own payload is real though its digest events hold filtered values, as the Activity feed allows', async () => {
    const run = { payload: { name: 'Ada' }, sensitiveFields: ['otp'] };
    const ownerJobs = [
      {
        _id: 'job-id',
        type: StepTypeEnum.DIGEST,
        executionDetails: [],
        step: { _id: 'step-id' },
        payload: { name: 'Ada' },
        digest: { type: 'regular', amount: 5, unit: 'minutes', events: [{ otp: FILTERED_VALUE }] },
      },
    ];
    const { usecase, parseEventRequest } = createUsecase(run);

    await usecase.execute(command);

    sinon.assert.calledOnce(parseEventRequest.execute);
    expect(parseEventRequest.execute.firstCall.args[0].payload).to.include({ name: 'Ada' });
    expect(mapFeedItemToDto({ ...run, jobs: ownerJobs } as never).redaction?.filtered).to.not.be.empty;
    expect(feedBlocksResend(run, ownerJobs)).to.equal(false);
  });

  it('resends a run with sensitive fields whose values are still real, before the run ended', async () => {
    const run = { payload: { otp: '123456' }, sensitiveFields: ['otp'] };
    const { usecase, parseEventRequest } = createUsecase(run);

    await usecase.execute(command);

    sinon.assert.calledOnce(parseEventRequest.execute);
    expect(feedBlocksResend(run)).to.equal(false);
  });
});
