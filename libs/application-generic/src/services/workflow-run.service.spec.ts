import { Test, TestingModule } from '@nestjs/testing';
import { JobRepository, MessageRepository, NotificationRepository, NotificationTemplateRepository } from '@novu/dal';
import { DeliveryLifecycleStatusEnum, FeatureFlagsKeysEnum, FILTERED_VALUE } from '@novu/shared';
import type { Mock } from 'vitest';
import { PinoLogger } from '../logging';
import { TraceLogRepository } from './analytic-logs/trace-log';
import { WorkflowRunStatusEnum } from './analytic-logs/types';
import { FeatureFlagsService } from './feature-flags';
import { FINAL_STAGE_JOB_PROJECTION } from './job-expiry/job-expiry';
import { RunFinalizer } from './job-expiry/run-finalizer.service';
import { type NotificationForTrace, WorkflowRunService } from './workflow-run.service';

// ESM-only dependencies pulled in transitively (analytic-logs → p-queue, feature-flags → LaunchDarkly);
// jest 27 cannot parse them, and the spec injects its own mocks anyway.
vi.mock('p-queue', () => ({ __esModule: true, default: class PQueueMock {} }));
vi.mock('@launchdarkly/node-server-sdk', () => ({ init: vi.fn() }));

describe('WorkflowRunService', () => {
  let service: WorkflowRunService;
  let notificationRepository: {
    findOne: Mock;
    tryWorkflowStatusTransition: Mock;
    tryDeliveryLifecycleTransition: Mock;
  };
  let notificationTemplateRepository: { findOne: Mock };
  let traceLogRepository: { createWorkflowRun: Mock };
  let featureFlagsService: { getFlag: Mock };
  let jobRepository: { find: Mock };
  let runFinalizer: { isEnabled: Mock; finalizeRun: Mock };
  let logger: { setContext: Mock; debug: Mock; trace: Mock; error: Mock };

  const notificationId = 'notif-1';
  const organizationId = 'org-1';
  const environmentId = 'env-1';
  const subscriberId = 'sub-1';

  const notification = {
    _id: notificationId,
    _templateId: 'template-1',
    _organizationId: organizationId,
    _environmentId: environmentId,
    _subscriberId: subscriberId,
    transactionId: 'txn-1',
    channels: ['in_app'],
    to: { subscriberId: 'ext-sub-1' },
  };

  const workflow = {
    name: 'Test Workflow',
    triggers: [{ identifier: 'test-workflow' }],
  };

  const statusTraceCalls = () =>
    traceLogRepository.createWorkflowRun.mock.calls.filter((call) =>
      String(call[0]?.[0]?.event_type || '').startsWith('workflow_run_status_')
    );

  beforeEach(async () => {
    notificationRepository = {
      findOne: vi.fn().mockResolvedValue(notification),
      tryWorkflowStatusTransition: vi.fn().mockResolvedValue({ isUpdated: true }),
      tryDeliveryLifecycleTransition: vi.fn().mockResolvedValue({ isUpdated: true }),
    };
    notificationTemplateRepository = {
      findOne: vi.fn().mockResolvedValue(workflow),
    };
    traceLogRepository = {
      createWorkflowRun: vi.fn().mockResolvedValue(undefined),
    };
    jobRepository = { find: vi.fn().mockResolvedValue([]) };
    runFinalizer = { isEnabled: vi.fn().mockResolvedValue(false), finalizeRun: vi.fn().mockResolvedValue(undefined) };
    featureFlagsService = {
      getFlag: vi.fn().mockImplementation(({ key }) => {
        if (key === FeatureFlagsKeysEnum.IS_WORKFLOW_RUN_TRACES_WRITE_ENABLED) {
          return Promise.resolve(true);
        }

        return Promise.resolve(false);
      }),
    };
    logger = {
      setContext: vi.fn(),
      debug: vi.fn(),
      trace: vi.fn(),
      error: vi.fn(),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        WorkflowRunService,
        { provide: JobRepository, useValue: jobRepository },
        { provide: MessageRepository, useValue: { find: vi.fn().mockResolvedValue([]) } },
        { provide: NotificationRepository, useValue: notificationRepository },
        { provide: NotificationTemplateRepository, useValue: notificationTemplateRepository },
        { provide: TraceLogRepository, useValue: traceLogRepository },
        { provide: FeatureFlagsService, useValue: featureFlagsService },
        { provide: PinoLogger, useValue: logger },
        { provide: RunFinalizer, useValue: runFinalizer },
      ],
    }).compile();

    service = module.get(WorkflowRunService);
  });

  describe('createWorkflowStatusTrace', () => {
    it('writes exactly one workflow_run_status_completed on first COMPLETED call', async () => {
      await service.createWorkflowStatusTrace(
        notificationId,
        'workflow_run_status_completed',
        { organizationId, environmentId },
        notification,
        workflow
      );

      expect(notificationRepository.tryWorkflowStatusTransition).toHaveBeenCalledWith(
        notificationId,
        organizationId,
        environmentId,
        'workflow_run_status_completed'
      );
      expect(traceLogRepository.createWorkflowRun).toHaveBeenCalledTimes(1);
      expect(traceLogRepository.createWorkflowRun).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({
            event_type: 'workflow_run_status_completed',
            entity_id: notificationId,
          }),
        ])
      );
    });

    it('writes zero additional status traces when tryWorkflowStatusTransition returns isUpdated false', async () => {
      notificationRepository.tryWorkflowStatusTransition.mockResolvedValue({
        isUpdated: false,
      });

      await service.createWorkflowStatusTrace(
        notificationId,
        'workflow_run_status_completed',
        { organizationId, environmentId },
        notification,
        workflow
      );

      expect(notificationRepository.tryWorkflowStatusTransition).toHaveBeenCalledTimes(1);
      expect(traceLogRepository.createWorkflowRun).not.toHaveBeenCalled();
      expect(logger.trace).toHaveBeenCalled();
    });

    it('writes zero status traces for ERROR after COMPLETED was already recorded', async () => {
      notificationRepository.tryWorkflowStatusTransition.mockResolvedValue({
        isUpdated: false,
      });

      await service.createWorkflowStatusTrace(
        notificationId,
        'workflow_run_status_error',
        { organizationId, environmentId },
        notification,
        workflow
      );

      expect(notificationRepository.tryWorkflowStatusTransition).toHaveBeenCalledWith(
        notificationId,
        organizationId,
        environmentId,
        'workflow_run_status_error'
      );
      expect(traceLogRepository.createWorkflowRun).not.toHaveBeenCalled();
    });
  });

  describe('updateDeliveryLifecycle', () => {
    it('writes zero status traces when emitStatusTrace is false (legacy path)', async () => {
      await service.updateDeliveryLifecycle({
        workflowStatus: WorkflowRunStatusEnum.COMPLETED,
        notificationId,
        environmentId,
        organizationId,
        _subscriberId: subscriberId,
        deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.INTERACTED,
        notification,
        workflow,
        emitStatusTrace: false,
      });

      expect(notificationRepository.tryWorkflowStatusTransition).not.toHaveBeenCalled();
      expect(statusTraceCalls()).toHaveLength(0);
    });

    it('writes zero status traces when emitStatusTrace is false (transition path)', async () => {
      featureFlagsService.getFlag.mockImplementation(({ key }) => {
        if (
          key === FeatureFlagsKeysEnum.IS_WORKFLOW_RUN_TRACES_WRITE_ENABLED ||
          key === FeatureFlagsKeysEnum.IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED
        ) {
          return Promise.resolve(true);
        }

        return Promise.resolve(false);
      });

      await service.updateDeliveryLifecycle({
        workflowStatus: WorkflowRunStatusEnum.COMPLETED,
        notificationId,
        environmentId,
        organizationId,
        _subscriberId: subscriberId,
        deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.INTERACTED,
        notification,
        workflow,
        emitStatusTrace: false,
      });

      expect(notificationRepository.tryWorkflowStatusTransition).not.toHaveBeenCalled();
      expect(statusTraceCalls()).toHaveLength(0);
    });
  });

  describe('sensitive fields', () => {
    const payload = { loginLink: 'https://novu.co/login?token=abc', name: 'Ada' };
    const controls = { steps: { email: { loginLink: 'https://novu.co/a', subject: 'Hi' } } };
    const notificationWithSensitiveFields = { ...notification, payload, controls, sensitiveFields: ['loginLink'] };

    const tracedRow = () => traceLogRepository.createWorkflowRun.mock.calls[0][0][0];
    const tracedPayload = () => JSON.parse(tracedRow().payload);

    const traceWriters: Array<[string, (passedNotification?: NotificationForTrace) => Promise<void>]> = [
      [
        'workflow status',
        (passedNotification) =>
          service.createWorkflowStatusTrace(
            notificationId,
            'workflow_run_status_completed',
            { organizationId, environmentId },
            passedNotification,
            workflow
          ),
      ],
      [
        'delivery lifecycle',
        (passedNotification) =>
          service.createDeliveryLifecycleTrace(
            notificationId,
            DeliveryLifecycleStatusEnum.DELIVERED,
            { organizationId, environmentId },
            undefined,
            passedNotification,
            workflow
          ),
      ],
      [
        'workflow run update',
        (passedNotification) =>
          service.updateDeliveryLifecycle({
            workflowStatus: WorkflowRunStatusEnum.COMPLETED,
            notificationId,
            environmentId,
            organizationId,
            _subscriberId: subscriberId,
            deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.CANCELED,
            notification: passedNotification,
            workflow,
            emitStatusTrace: false,
          }),
      ],
    ];

    for (const [name, writeTrace] of traceWriters) {
      it(`writes the ${name} trace with the run's sensitive fields filtered from the payload and the controls`, async () => {
        await writeTrace(notificationWithSensitiveFields);

        expect(traceLogRepository.createWorkflowRun).toHaveBeenCalledTimes(1);
        expect(tracedPayload()).toEqual({ ...payload, loginLink: FILTERED_VALUE });
        expect(JSON.parse(tracedRow().control_values)).toEqual({
          steps: { email: { loginLink: FILTERED_VALUE, subject: 'Hi' } },
        });
      });

      it(`writes the ${name} trace with the payload as it is for a run without sensitive fields`, async () => {
        await writeTrace({ ...notification, payload });

        expect(tracedPayload()).toEqual(payload);
      });
    }

    it('reads the run’s sensitive fields with the notification when none is passed', async () => {
      notificationRepository.findOne.mockResolvedValue(notificationWithSensitiveFields);

      await service.createDeliveryLifecycleTrace(
        notificationId,
        DeliveryLifecycleStatusEnum.DELIVERED,
        { organizationId, environmentId },
        undefined,
        undefined,
        workflow
      );

      expect(notificationRepository.findOne).toHaveBeenCalledWith(
        expect.objectContaining({
          _id: notificationId,
          _organizationId: organizationId,
          _environmentId: environmentId,
        }),
        expect.objectContaining({ payload: 1, sensitiveFields: 1 })
      );
      expect(tracedPayload()).toEqual({ ...payload, loginLink: FILTERED_VALUE });
    });
  });

  describe('jobs read with IS_FINISHED_JOB_READS_DISABLED', () => {
    const enableFlags = (...enabled: FeatureFlagsKeysEnum[]) => {
      featureFlagsService.getFlag.mockImplementation(({ key }) => Promise.resolve(enabled.includes(key)));
    };

    const update = (deliveryLifecycleStatus?: DeliveryLifecycleStatusEnum) =>
      service.updateDeliveryLifecycle({
        workflowStatus: WorkflowRunStatusEnum.COMPLETED,
        notificationId,
        environmentId,
        organizationId,
        _subscriberId: subscriberId,
        ...(deliveryLifecycleStatus && { deliveryLifecycleStatus }),
        notification,
        workflow,
        emitStatusTrace: false,
      });

    // What an update leaves behind: the lifecycle transitions on the notification and the traces it emits.
    const writes = () => ({
      transitions: notificationRepository.tryDeliveryLifecycleTransition.mock.calls,
      traces: traceLogRepository.createWorkflowRun.mock.calls.map((call) => call[0]?.[0]?.event_type),
    });

    it.each([
      ['legacy', []],
      ['transition', [FeatureFlagsKeysEnum.IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED]],
    ])('skips the jobs read for a provided status and writes the same result (%s path)', async (_path, pathFlags) => {
      const tracesFlag = FeatureFlagsKeysEnum.IS_WORKFLOW_RUN_TRACES_WRITE_ENABLED;
      enableFlags(tracesFlag, ...pathFlags);
      await update(DeliveryLifecycleStatusEnum.INTERACTED);
      expect(jobRepository.find).toHaveBeenCalledTimes(1);
      const writesWithJobsRead = structuredClone(writes());
      expect(writesWithJobsRead.transitions.length + writesWithJobsRead.traces.length).toBeGreaterThan(0);

      jobRepository.find.mockClear();
      notificationRepository.tryDeliveryLifecycleTransition.mockClear();
      traceLogRepository.createWorkflowRun.mockClear();
      enableFlags(tracesFlag, ...pathFlags, FeatureFlagsKeysEnum.IS_FINISHED_JOB_READS_DISABLED);
      await update(DeliveryLifecycleStatusEnum.INTERACTED);

      expect(jobRepository.find).not.toHaveBeenCalled();
      expect(writes()).toEqual(writesWithJobsRead);
    });

    it('still reads jobs when no status is provided', async () => {
      enableFlags(FeatureFlagsKeysEnum.IS_FINISHED_JOB_READS_DISABLED);

      await update();

      expect(jobRepository.find).toHaveBeenCalledTimes(1);
    });

    it.each([DeliveryLifecycleStatusEnum.SENT, DeliveryLifecycleStatusEnum.DELIVERED])(
      'still reads jobs on the legacy path for a provided %s status',
      async (status) => {
        enableFlags(FeatureFlagsKeysEnum.IS_FINISHED_JOB_READS_DISABLED);

        await update(status);

        expect(jobRepository.find).toHaveBeenCalledTimes(1);
      }
    );
  });

  describe('final stage of a run (IS_JOB_EXPIRY_ENABLED)', () => {
    const jobs = [
      { _id: 'job-1', type: 'trigger', status: 'completed', expireAt: '2027-01-01T00:00:00.000Z' },
      { _id: 'job-2', type: 'email', status: 'completed', expireAt: '2027-01-01T00:00:00.000Z' },
    ];

    const enableTransitionPath = (isEnabled: boolean) => {
      featureFlagsService.getFlag.mockImplementation(({ key }) =>
        Promise.resolve(isEnabled && key === FeatureFlagsKeysEnum.IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED)
      );
    };

    const update = (overrides: Partial<Parameters<WorkflowRunService['updateDeliveryLifecycle']>[0]> = {}) =>
      service.updateDeliveryLifecycle({
        workflowStatus: WorkflowRunStatusEnum.COMPLETED,
        notificationId,
        environmentId,
        organizationId,
        _subscriberId: subscriberId,
        notification,
        workflow,
        ...overrides,
      });

    beforeEach(() => {
      runFinalizer.isEnabled.mockResolvedValue(true);
      jobRepository.find.mockResolvedValue(jobs);
    });

    describe.each([
      ['legacy', false],
      ['transition', true],
    ])('%s path', (_path, isTransitionPath) => {
      beforeEach(() => enableTransitionPath(isTransitionPath));

      it('hands a run that may have ended to its final stage, with the jobs it has just read', async () => {
        await update();

        expect(runFinalizer.isEnabled).toHaveBeenCalledWith({ organizationId, environmentId });
        expect(jobRepository.find).toHaveBeenCalledTimes(1);
        const [query, projection] = jobRepository.find.mock.calls[0];
        expect(query).toMatchObject({ _notificationId: notificationId, _environmentId: environmentId });
        expect(projection).toBe(`${FINAL_STAGE_JOB_PROJECTION} deliveryLifecycleState _mergedDigestId`);
        expect(runFinalizer.finalizeRun).toHaveBeenCalledTimes(1);
        expect(runFinalizer.finalizeRun).toHaveBeenCalledWith({ notificationId, environmentId, organizationId, jobs });
      });

      it('lets the final stage read the jobs itself when the read hit its limit', async () => {
        jobRepository.find.mockResolvedValue(Array.from({ length: 100 }, (_, index) => ({ ...jobs[1], _id: index })));

        await update();

        expect(runFinalizer.finalizeRun).toHaveBeenCalledWith({
          notificationId,
          environmentId,
          organizationId,
          jobs: undefined,
        });
      });

      it.each([
        ['the run is still processing', { workflowStatus: WorkflowRunStatusEnum.PROCESSING }],
        ['the update comes from an interaction after the run', { emitStatusTrace: false }],
        ['the caller provides the status', { deliveryLifecycleStatus: DeliveryLifecycleStatusEnum.INTERACTED }],
      ])('leaves the final stage alone when %s', async (_name, overrides) => {
        await update(overrides);

        expect(runFinalizer.isEnabled).not.toHaveBeenCalled();
        expect(runFinalizer.finalizeRun).not.toHaveBeenCalled();
        expect(jobRepository.find.mock.calls[0]?.[1]).not.toBe(
          `${FINAL_STAGE_JOB_PROJECTION} deliveryLifecycleState _mergedDigestId`
        );
      });

      it('reads the jobs as before, and finalizes nothing, when job expiry is off', async () => {
        runFinalizer.isEnabled.mockResolvedValue(false);

        await update();

        expect(runFinalizer.finalizeRun).not.toHaveBeenCalled();
        expect(jobRepository.find.mock.calls[0][1]).toEqual(expect.objectContaining({ _id: 1, status: 1 }));
      });
    });
  });
});
