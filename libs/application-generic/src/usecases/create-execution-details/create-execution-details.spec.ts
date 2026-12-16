import { Test } from '@nestjs/testing';
import { DalService, ExecutionDetailsRepository, JobEntity } from '@novu/dal';
import { ExecutionDetailsSourceEnum, ExecutionDetailsStatusEnum, FILTERED_VALUE, StepTypeEnum } from '@novu/shared';
import { FeatureFlagsService } from '../../services';
import { TraceLogRepository } from '../../services/analytic-logs/trace-log';
import { CreateExecutionDetailsCommand } from './create-execution-details.command';
import { CreateExecutionDetails } from './create-execution-details.usecase';
import { mapExecutionDetailsCommandToEntity } from './dtos/execution-details.dto';
import { DetailEnum } from './types';

describe('Create Execution Details', () => {
  const dalService = new DalService();
  const executionDetailsRepository = new ExecutionDetailsRepository();
  const traceLogRepository = { createStepRun: vi.fn() };
  let useCase: CreateExecutionDetails;

  beforeAll(async () => {
    await dalService.connect(process.env.MONGO_URL as string);
  });

  afterAll(async () => {
    await dalService.disconnect();
  });

  beforeEach(async () => {
    traceLogRepository.createStepRun.mockReset();

    const moduleRef = await Test.createTestingModule({
      providers: [
        CreateExecutionDetails,
        ExecutionDetailsRepository,
        { provide: TraceLogRepository, useValue: traceLogRepository },
        {
          provide: FeatureFlagsService,
          useValue: { getFlag: vi.fn(async ({ defaultValue }) => defaultValue) },
        },
      ],
    }).compile();

    useCase = moduleRef.get<CreateExecutionDetails>(CreateExecutionDetails);
  });

  it('should create the execution details for a job of a notification', async () => {
    const environmentId = ExecutionDetailsRepository.createObjectId();
    const jobId = ExecutionDetailsRepository.createObjectId();
    const command = CreateExecutionDetailsCommand.create({
      organizationId: ExecutionDetailsRepository.createObjectId(),
      environmentId,
      subscriberId: 'test-subscriber-id',
      _subscriberId: ExecutionDetailsRepository.createObjectId(),
      jobId,
      notificationId: ExecutionDetailsRepository.createObjectId(),
      notificationTemplateId: ExecutionDetailsRepository.createObjectId(),
      messageId: ExecutionDetailsRepository.createObjectId(),
      providerId: 'test-provider-id',
      transactionId: 'test-transaction-id',
      channel: StepTypeEnum.SMS,
      detail: DetailEnum.MESSAGE_SENT,
      source: ExecutionDetailsSourceEnum.WEBHOOK,
      status: ExecutionDetailsStatusEnum.SUCCESS,
      isTest: false,
      isRetry: false,
      workflowRunIdentifier: 'test-workflow-run-identifier',
    });

    await useCase.execute(command);

    const stored = await executionDetailsRepository.findOne({ _environmentId: environmentId, _jobId: jobId });
    expect(stored?._id).toBeDefined();
    expect(stored?.createdAt).toBeDefined();
    expect(stored?.detail).toEqual(DetailEnum.MESSAGE_SENT);

    expect(traceLogRepository.createStepRun).toHaveBeenCalledWith([
      expect.objectContaining({
        event_type: 'message_sent',
        status: 'success',
        entity_id: jobId,
        external_subscriber_id: 'test-subscriber-id',
      }),
    ]);
  });

  it("stores raw with the run's sensitive fields filtered, in Mongo and in the trace", async () => {
    const environmentId = ExecutionDetailsRepository.createObjectId();
    const jobId = ExecutionDetailsRepository.createObjectId();
    const command = buildCommand({
      environmentId,
      jobId,
      raw: JSON.stringify({ loginLink: LOGIN_LINK, response: JSON.stringify({ loginLink: LOGIN_LINK }) }),
      sensitiveFields: ['loginLink'],
    });

    await useCase.execute(command);

    const expectedRaw = { loginLink: FILTERED_VALUE, response: JSON.stringify({ loginLink: FILTERED_VALUE }) };
    const stored = await executionDetailsRepository.findOne({ _environmentId: environmentId, _jobId: jobId });
    expect(JSON.parse(stored?.raw as string)).toEqual(expectedRaw);
    const [[trace]] = traceLogRepository.createStepRun.mock.calls[0];
    expect(JSON.parse(trace.raw_data)).toEqual(expectedRaw);
  });
});

const LOGIN_LINK = 'https://novu.co/login?token=abc';

function buildCommand(overrides: Partial<CreateExecutionDetailsCommand> = {}): CreateExecutionDetailsCommand {
  return CreateExecutionDetailsCommand.create({
    organizationId: ExecutionDetailsRepository.createObjectId(),
    environmentId: ExecutionDetailsRepository.createObjectId(),
    subscriberId: 'test-subscriber-id',
    _subscriberId: ExecutionDetailsRepository.createObjectId(),
    jobId: ExecutionDetailsRepository.createObjectId(),
    notificationId: ExecutionDetailsRepository.createObjectId(),
    notificationTemplateId: ExecutionDetailsRepository.createObjectId(),
    transactionId: 'test-transaction-id',
    channel: StepTypeEnum.EMAIL,
    detail: DetailEnum.MESSAGE_CREATED,
    source: ExecutionDetailsSourceEnum.INTERNAL,
    status: ExecutionDetailsStatusEnum.PENDING,
    isTest: false,
    isRetry: false,
    workflowRunIdentifier: 'test-workflow-run-identifier',
    ...overrides,
  });
}

describe('Execution details of a run with sensitive fields', () => {
  it("takes the run's sensitive fields from the job", () => {
    const details = CreateExecutionDetailsCommand.getDetailsFromJob({
      _id: 'job-id',
      _environmentId: 'environment-id',
      _organizationId: 'organization-id',
      _notificationId: 'notification-id',
      sensitiveFields: ['loginLink'],
    } as JobEntity);

    expect(details.sensitiveFields).toEqual(['loginLink']);
  });

  it('maps raw filtered and leaves the sensitive fields themselves out of the stored entity', () => {
    const entity = mapExecutionDetailsCommandToEntity(
      buildCommand({ raw: JSON.stringify({ loginLink: LOGIN_LINK, name: 'Ada' }), sensitiveFields: ['loginLink'] })
    );

    expect(JSON.parse(entity.raw as string)).toEqual({ loginLink: FILTERED_VALUE, name: 'Ada' });
    expect(entity).not.toHaveProperty('sensitiveFields');
  });

  it("maps a matching step condition's actual value filtered, as the condition names its field apart from it", () => {
    const condition = { filter: 'Payload', expected: 'x', operator: 'EQUAL', passed: false };
    const raw = JSON.stringify({
      payload: { user: { loginLink: LOGIN_LINK }, plan: 'pro' },
      conditions: [
        { ...condition, field: 'user.loginLink', actual: LOGIN_LINK },
        { ...condition, field: 'plan', actual: 'pro' },
      ],
    });

    const entity = mapExecutionDetailsCommandToEntity(buildCommand({ raw, sensitiveFields: ['loginLink'] }));

    expect(JSON.parse(entity.raw as string)).toEqual({
      payload: { user: { loginLink: FILTERED_VALUE }, plan: 'pro' },
      conditions: [
        { ...condition, field: 'user.loginLink', actual: FILTERED_VALUE },
        { ...condition, field: 'plan', actual: 'pro' },
      ],
    });
  });

  it('maps raw as it is for a run without sensitive fields', () => {
    const raw = JSON.stringify({ loginLink: LOGIN_LINK });

    expect(mapExecutionDetailsCommandToEntity(buildCommand({ raw })).raw).toBe(raw);
  });
});
