import { NotificationStepEntity } from '@novu/dal';
import { DigestTypeEnum, FeatureFlagsKeysEnum, FILTERED_VALUE, ResourceEnum, StepTypeEnum } from '@novu/shared';
import type { Mock } from 'vitest';
import { buildUsageKey } from '../../services/cache';
import { getFilterSensitiveFields } from '../../services/data-privacy/filter-sensitive-fields';
import { DigestFilterSteps } from '../digest-filter-steps';
import { CreateNotificationJobsCommand } from './create-notification-jobs.command';
import { CreateNotificationJobs } from './create-notification-jobs.usecase';

// ESM-only dependencies pulled in transitively (analytic-logs → p-queue, feature-flags → LaunchDarkly);
// jest 27 cannot parse them, and the spec injects its own mocks anyway.
vi.mock('p-queue', () => ({ __esModule: true, default: class PQueueMock {} }));
vi.mock('@launchdarkly/node-server-sdk', () => ({ init: vi.fn() }));
// The real helper unless a test sets what Filter answers.
vi.mock('../../services/data-privacy/filter-sensitive-fields', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/data-privacy/filter-sensitive-fields')>();

  return { ...actual, getFilterSensitiveFields: vi.fn(actual.getFilterSensitiveFields) };
});

const ENVIRONMENT_ID = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const ORGANIZATION_ID = 'aaaaaaaaaaaaaaaaaaaaaaa2';
const USER_ID = 'aaaaaaaaaaaaaaaaaaaaaaa3';
const WORKFLOW_ID = 'aaaaaaaaaaaaaaaaaaaaaaa4';
const SUBSCRIBER_ID = 'aaaaaaaaaaaaaaaaaaaaaaa5';
const NOTIFICATION_ID = 'aaaaaaaaaaaaaaaaaaaaaaa6';
const EMAIL_TEMPLATE_ID = 'aaaaaaaaaaaaaaaaaaaaaaa7';
const MISSING_TEMPLATE_ID = 'aaaaaaaaaaaaaaaaaaaaaaa8';
const DIGEST_TEMPLATE_ID = 'aaaaaaaaaaaaaaaaaaaaaaa9';

describe('CreateNotificationJobs', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function buildUsecase() {
    const notificationRepository = {
      create: vi.fn().mockResolvedValue({
        _id: NOTIFICATION_ID,
        _templateId: WORKFLOW_ID,
        _subscriberId: SUBSCRIBER_ID,
        transactionId: 'tx_1',
        channels: [],
      }),
    };
    const traceLogRepository = { createWorkflowRun: vi.fn() };
    const featureFlagsService = { getFlag: vi.fn().mockResolvedValue(false) };
    const cacheService = { incrIfExistsAtomic: vi.fn() };
    const organizationRepository = { findById: vi.fn() };
    const environmentRepository = { findByIdAndOrganization: vi.fn() };
    const inMemoryLRUCacheService = { get: vi.fn((_store, _key, load: () => unknown) => load()) };
    const logger = { error: vi.fn(), setContext: vi.fn() };
    const digestFilterSteps = new DigestFilterSteps();

    const usecase = new CreateNotificationJobs(
      digestFilterSteps,
      notificationRepository as never,
      traceLogRepository as never,
      featureFlagsService as never,
      cacheService as never,
      organizationRepository as never,
      environmentRepository as never,
      inMemoryLRUCacheService as never,
      logger as never
    );

    return {
      usecase,
      notificationRepository,
      digestFilterSteps,
      traceLogRepository,
      featureFlagsService,
      cacheService,
      organizationRepository,
      environmentRepository,
      inMemoryLRUCacheService,
      logger,
    };
  }

  function buildEmailStep(overrides: Partial<NotificationStepEntity> = {}): NotificationStepEntity {
    return {
      _templateId: EMAIL_TEMPLATE_ID,
      stepId: 'email-step',
      active: true,
      template: { _id: EMAIL_TEMPLATE_ID, type: StepTypeEnum.EMAIL },
      ...overrides,
    } as NotificationStepEntity;
  }

  function buildBrokenStep(): NotificationStepEntity {
    return {
      _templateId: MISSING_TEMPLATE_ID,
      stepId: 'broken-step',
      active: true,
      template: null,
    } as NotificationStepEntity;
  }

  function buildDigestStep(): NotificationStepEntity {
    return {
      _templateId: DIGEST_TEMPLATE_ID,
      stepId: 'digest-step',
      active: true,
      template: { _id: DIGEST_TEMPLATE_ID, type: StepTypeEnum.DIGEST },
      metadata: { type: DigestTypeEnum.REGULAR, amount: 1, unit: 'hours' },
    } as NotificationStepEntity;
  }

  function buildCommand(steps: NotificationStepEntity[]): CreateNotificationJobsCommand {
    return {
      environmentId: ENVIRONMENT_ID,
      organizationId: ORGANIZATION_ID,
      userId: USER_ID,
      identifier: 'test-workflow',
      overrides: {},
      payload: {},
      subscriber: { _id: SUBSCRIBER_ID, subscriberId: 'external-subscriber-1' },
      template: { _id: WORKFLOW_ID, name: 'Test workflow', steps, tags: [], triggers: [] },
      templateProviderIds: {},
      to: { subscriberId: 'external-subscriber-1' },
      transactionId: 'tx_1',
      contextKeys: [],
    } as CreateNotificationJobsCommand;
  }

  it('should skip active steps with a missing template and build jobs for the valid ones', async () => {
    const { usecase, logger } = buildUsecase();
    const command = buildCommand([buildEmailStep(), buildBrokenStep()]);

    const jobs = await usecase.execute(command);

    expect(jobs.map((job) => job.type)).toEqual([StepTypeEnum.TRIGGER, StepTypeEnum.EMAIL]);
    expect(logger.error).toHaveBeenCalledWith(expect.stringContaining(MISSING_TEMPLATE_ID));
  });

  it('should throw when all active steps have missing templates', async () => {
    const { usecase, notificationRepository } = buildUsecase();
    const command = buildCommand([buildBrokenStep()]);

    await expect(usecase.execute(command)).rejects.toThrow(
      `No active steps with templates found for workflow ${WORKFLOW_ID}`
    );
    expect(notificationRepository.create).not.toHaveBeenCalled();
  });

  it('should never reintroduce steps with missing templates through the digest path', async () => {
    const { usecase, digestFilterSteps } = buildUsecase();
    const digestFilterStepsSpy = vi.spyOn(digestFilterSteps, 'execute');
    const command = buildCommand([buildDigestStep(), buildBrokenStep()]);

    const jobs = await usecase.execute(command);

    expect(jobs.map((job) => job.type)).toEqual([StepTypeEnum.TRIGGER, StepTypeEnum.DIGEST]);
    // The digest path receives the already-filtered steps, so the orphan never re-enters
    const digestCommand = digestFilterStepsSpy.mock.calls[0][0];
    expect(digestCommand.steps.map((step) => step._templateId)).toEqual([DIGEST_TEMPLATE_ID]);
  });

  it('should ignore inactive steps with missing templates', async () => {
    const { usecase, logger } = buildUsecase();
    const inactiveBrokenStep = { ...buildBrokenStep(), active: false } as NotificationStepEntity;
    const command = buildCommand([buildEmailStep(), inactiveBrokenStep]);

    const jobs = await usecase.execute(command);

    expect(jobs.map((job) => job.type)).toEqual([StepTypeEnum.TRIGGER, StepTypeEnum.EMAIL]);
    expect(logger.error).not.toHaveBeenCalled();
  });

  it('should persist explicit null _agentId on jobs', async () => {
    const { usecase } = buildUsecase();
    const command = {
      ...buildCommand([buildEmailStep()]),
      _agentId: null,
    } as CreateNotificationJobsCommand;

    const jobs = await usecase.execute(command);

    expect(jobs.every((job) => job._agentId === null)).toBe(true);
  });

  it('should omit _agentId from jobs when not provided', async () => {
    const { usecase } = buildUsecase();
    const command = buildCommand([buildEmailStep()]);

    const jobs = await usecase.execute(command);

    expect(jobs.every((job) => !Object.prototype.hasOwnProperty.call(job, '_agentId'))).toBe(true);
  });

  it('should persist trigger agent ObjectId on jobs', async () => {
    const { usecase } = buildUsecase();
    const agentObjectId = 'bbbbbbbbbbbbbbbbbbbbbbb1';
    const command = {
      ...buildCommand([buildEmailStep()]),
      _agentId: agentObjectId,
    } as CreateNotificationJobsCommand;

    const jobs = await usecase.execute(command);

    expect(jobs.every((job) => job._agentId === agentObjectId)).toBe(true);
  });

  describe('usage counter increment', () => {
    const usageKey = buildUsageKey({ _organizationId: ORGANIZATION_ID, resourceType: ResourceEnum.EVENTS });

    function buildStampedCommand(): CreateNotificationJobsCommand {
      return { ...buildCommand([buildEmailStep()]), incrementUsageInWorker: true };
    }

    function enableTracesWrite(featureFlagsService: { getFlag: Mock }) {
      featureFlagsService.getFlag.mockImplementation(
        async ({ key }: { key: FeatureFlagsKeysEnum }) =>
          key === FeatureFlagsKeysEnum.IS_WORKFLOW_RUN_TRACES_WRITE_ENABLED
      );
    }

    it('should increment the organization usage counter once for a stamped job, even with traces disabled', async () => {
      const { usecase, cacheService, traceLogRepository } = buildUsecase();

      await usecase.execute(buildStampedCommand());

      expect(traceLogRepository.createWorkflowRun).not.toHaveBeenCalled();
      expect(cacheService.incrIfExistsAtomic).toHaveBeenCalledTimes(1);
      expect(cacheService.incrIfExistsAtomic).toHaveBeenCalledWith(usageKey);
    });

    it('should increment after the processing trace is pushed when traces are enabled', async () => {
      const { usecase, cacheService, traceLogRepository, featureFlagsService } = buildUsecase();
      enableTracesWrite(featureFlagsService);

      await usecase.execute(buildStampedCommand());

      expect(traceLogRepository.createWorkflowRun).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({ event_type: 'workflow_run_status_processing' })])
      );
      const [tracePushOrder] = traceLogRepository.createWorkflowRun.mock.invocationCallOrder;
      const [incrementOrder] = cacheService.incrIfExistsAtomic.mock.invocationCallOrder;
      expect(incrementOrder).toBeGreaterThan(tracePushOrder);
    });

    it('should still increment when the trace push throws', async () => {
      const { usecase, cacheService, traceLogRepository, featureFlagsService, logger } = buildUsecase();
      enableTracesWrite(featureFlagsService);
      traceLogRepository.createWorkflowRun.mockRejectedValue(new Error('ClickHouse unavailable'));

      await usecase.execute(buildStampedCommand());

      expect(cacheService.incrIfExistsAtomic).toHaveBeenCalledTimes(1);
      expect(cacheService.incrIfExistsAtomic).toHaveBeenCalledWith(usageKey);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({ notificationId: NOTIFICATION_ID }),
        'Failed to create workflow run'
      );
    });

    it.each([
      ['absent', {}],
      ['false', { incrementUsageInWorker: false }],
    ])('should not increment when the stamp is %s', async (_label, stamp) => {
      const { usecase, cacheService } = buildUsecase();
      await usecase.execute({ ...buildCommand([buildEmailStep()]), ...stamp });

      expect(cacheService.incrIfExistsAtomic).not.toHaveBeenCalled();
    });

    it('should still return the jobs when the increment fails', async () => {
      const { usecase, cacheService, logger } = buildUsecase();
      cacheService.incrIfExistsAtomic.mockRejectedValue(new Error('Redis unavailable'));

      const jobs = await usecase.execute(buildStampedCommand());

      expect(jobs.map((job) => job.type)).toEqual([StepTypeEnum.TRIGGER, StepTypeEnum.EMAIL]);
      expect(logger.error).toHaveBeenCalledWith(
        expect.objectContaining({
          notificationId: NOTIFICATION_ID,
          organizationId: ORGANIZATION_ID,
        }),
        'Failed to increment usage counter'
      );
    });
  });

  describe('overrides dedup', () => {
    const triggerOverrides = {
      email: { toRecipient: 'override@example.com' },
      delay: { amount: 5, unit: 'seconds' },
    };

    function setOverridesDedup(featureFlagsService: { getFlag: Mock }, enabled: boolean) {
      featureFlagsService.getFlag.mockImplementation(
        async ({ key }: { key: FeatureFlagsKeysEnum }) =>
          enabled && key === FeatureFlagsKeysEnum.IS_OVERRIDES_DEDUP_ENABLED
      );
    }

    function buildCommandWithOverrides(): CreateNotificationJobsCommand {
      return { ...buildCommand([buildEmailStep()]), overrides: triggerOverrides } as CreateNotificationJobsCommand;
    }

    it('should persist overrides on the notification and on every job when the flag is off', async () => {
      const { usecase, notificationRepository, featureFlagsService } = buildUsecase();
      setOverridesDedup(featureFlagsService, false);

      const jobs = await usecase.execute(buildCommandWithOverrides());

      expect(notificationRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ overrides: triggerOverrides })
      );
      expect(jobs.map((job) => job.type)).toEqual([StepTypeEnum.TRIGGER, StepTypeEnum.EMAIL]);
      expect(jobs.every((job) => job.overrides === triggerOverrides)).toBe(true);
    });

    it('should persist overrides only on the notification when the flag is on', async () => {
      const { usecase, notificationRepository, featureFlagsService } = buildUsecase();
      setOverridesDedup(featureFlagsService, true);

      const jobs = await usecase.execute(buildCommandWithOverrides());

      expect(notificationRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ overrides: triggerOverrides })
      );
      expect(jobs.map((job) => job.type)).toEqual([StepTypeEnum.TRIGGER, StepTypeEnum.EMAIL]);
      expect(jobs.every((job) => job.overrides === undefined)).toBe(true);
    });

    it.each([false, true])(
      'should not persist empty overrides on the notification when the flag is %s',
      async (enabled) => {
        const { usecase, notificationRepository, featureFlagsService } = buildUsecase();
        setOverridesDedup(featureFlagsService, enabled);

        await usecase.execute(buildCommand([buildEmailStep()]));

        const [notificationInput] = notificationRepository.create.mock.calls[0];
        expect(Object.prototype.hasOwnProperty.call(notificationInput, 'overrides')).toBe(false);
      }
    );
  });

  it.each([false, true])(
    'should carry code-first workflow metadata on channel jobs when step dedup is %s',
    async (isJobStepDedupEnabled) => {
      const { usecase, featureFlagsService } = buildUsecase();
      featureFlagsService.getFlag.mockResolvedValueOnce(false).mockResolvedValueOnce(isJobStepDedupEnabled);
      const command = buildCommand([buildEmailStep()]);
      command.bridgeUrl = 'https://example.com/bridge';
      command.template.name = 'Order confirmation';
      command.template.description = 'Sent after an order is placed';

      const jobs = await usecase.execute(command);
      const emailJob = jobs.find((job) => job.type === StepTypeEnum.EMAIL);

      expect(emailJob?.step).toMatchObject({
        workflowMetadata: {
          name: 'Order confirmation',
          description: 'Sent after an order is placed',
        },
      });
    }
  );

  describe('sensitive fields', () => {
    const LOGIN_LINK = 'https://novu.co/login?token=abc';

    beforeEach(() => {
      vi.stubEnv('NOVU_ENTERPRISE', 'true');
      // Back to the real helper, with no answer a previous test queued and didn't use.
      vi.mocked(getFilterSensitiveFields).mockReset();
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    it("stores the organization's sensitive fields on the notification when Filter applies to the run", async () => {
      vi.mocked(getFilterSensitiveFields).mockResolvedValueOnce(['loginLink']);
      const { usecase, notificationRepository, ...dependencies } = buildUsecase();

      await usecase.execute(buildCommand([buildEmailStep()]));

      expect(getFilterSensitiveFields).toHaveBeenCalledWith(
        {
          featureFlagsService: dependencies.featureFlagsService,
          organizationRepository: dependencies.organizationRepository,
          environmentRepository: dependencies.environmentRepository,
          inMemoryLRUCacheService: dependencies.inMemoryLRUCacheService,
        },
        // No member asks for a trigger, so Filter is decided per organization, like request logs and conversations.
        { organizationId: ORGANIZATION_ID, environmentId: ENVIRONMENT_ID }
      );
      expect(notificationRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({ sensitiveFields: ['loginLink'] })
      );
    });

    it('leaves the field out of the notification when Filter does not apply', async () => {
      vi.mocked(getFilterSensitiveFields).mockResolvedValueOnce(undefined);
      const { usecase, notificationRepository } = buildUsecase();

      await usecase.execute(buildCommand([buildEmailStep()]));

      expect(notificationRepository.create.mock.calls[0][0]).not.toHaveProperty('sensitiveFields');
    });

    it('reads neither the organization nor the environment while the Data privacy flag is off', async () => {
      const { usecase, notificationRepository, featureFlagsService, ...dependencies } = buildUsecase();

      await usecase.execute(buildCommand([buildEmailStep()]));

      expect(featureFlagsService.getFlag).toHaveBeenCalledWith(
        expect.objectContaining({ key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED })
      );
      expect(dependencies.inMemoryLRUCacheService.get).not.toHaveBeenCalled();
      expect(dependencies.organizationRepository.findById).not.toHaveBeenCalled();
      expect(dependencies.environmentRepository.findByIdAndOrganization).not.toHaveBeenCalled();
      expect(notificationRepository.create.mock.calls[0][0]).not.toHaveProperty('sensitiveFields');
    });

    it('writes the processing traces with the sensitive fields filtered and keeps the real payload for delivery', async () => {
      vi.mocked(getFilterSensitiveFields).mockResolvedValueOnce(['loginLink']);
      const { usecase, notificationRepository, traceLogRepository, featureFlagsService } = buildUsecase();
      notificationRepository.create.mockImplementation(async (notification: object) => ({
        _id: NOTIFICATION_ID,
        ...notification,
      }));
      featureFlagsService.getFlag.mockImplementation(
        async ({ key }: { key: FeatureFlagsKeysEnum }) =>
          key === FeatureFlagsKeysEnum.IS_WORKFLOW_RUN_TRACES_WRITE_ENABLED
      );
      const command = buildCommand([buildEmailStep()]);
      command.payload = { loginLink: LOGIN_LINK, name: 'Ada' };

      await usecase.execute(command);

      const [traces] = traceLogRepository.createWorkflowRun.mock.calls[0];
      expect(traces.map((trace: { payload: string }) => JSON.parse(trace.payload))).toEqual([
        { loginLink: FILTERED_VALUE, name: 'Ada' },
        { loginLink: FILTERED_VALUE, name: 'Ada' },
      ]);
      expect(notificationRepository.create.mock.calls[0][0].payload).toEqual({ loginLink: LOGIN_LINK, name: 'Ada' });
    });
  });
});
