import { createHmac } from 'node:crypto';
import { DetailEnum } from '@novu/application-generic';
import { FILTERED_VALUE, SECRET_MASK } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { ExecuteHttpRequestStep } from './execute-http-request-step.usecase';
import { SendMessageChannelCommand } from './send-message-channel.command';
import { SendMessageResultFailed, SendMessageStatus } from './send-message-type.usecase';

describe('ExecuteHttpRequestStep - steps namespace', () => {
  function buildDigestStepsMap() {
    return {
      'digest-step': {
        events: [
          {
            id: 'event_1',
            time: '2026-07-23T09:00:00.000Z',
            payload: { name: 'Ada', orderId: '123' },
          },
          {
            id: 'event_2',
            time: '2026-07-23T09:01:00.000Z',
            payload: { name: 'Grace', orderId: '456' },
          },
        ],
        eventCount: 2,
        countSummary: '2 notifications',
        sentenceSummary: 'Ada, Grace',
      },
    };
  }

  function buildUsecase(
    controls: Record<string, unknown>,
    wasConditionEvaluationTraced = false,
    secretKeys: string[] = ['secret-key']
  ) {
    const createExecutionDetails = { execute: sinon.stub().resolves(undefined) };
    const jobRepository = { updateOne: sinon.stub().resolves(undefined) };
    const httpClientService = {
      request: sinon.stub().resolves({
        statusCode: 200,
        body: '{"ok":true}',
        headers: {},
      }),
    };
    const controlValuesRepository = {
      findOne: sinon.stub().resolves({ controls }),
    };
    const notificationTemplateRepository = {
      findById: sinon.stub().resolves({
        _id: 'tpl_1',
        origin: 'novu-cloud',
      }),
    };
    const getDecryptedSecretKey = {
      execute: sinon.stub().resolves(secretKeys[0]),
      executeAll: sinon.stub().resolves(secretKeys),
    };
    const executeBridgeJob = {
      buildStepsMap: sinon.stub().resolves(buildDigestStepsMap()),
    };
    const logger = {
      error: sinon.stub(),
    };

    const createStepConditionEvaluationDetail = {
      execute: sinon.stub().resolves(wasConditionEvaluationTraced),
      isEnabled: sinon.stub().resolves(false),
    };

    const usecase = new ExecuteHttpRequestStep(
      jobRepository as never,
      httpClientService as never,
      controlValuesRepository as never,
      notificationTemplateRepository as never,
      logger as never,
      getDecryptedSecretKey as never,
      executeBridgeJob as never,
      createStepConditionEvaluationDetail as never,
      {} as never,
      createExecutionDetails as never
    );

    return {
      usecase,
      httpClientService,
      executeBridgeJob,
      createExecutionDetails,
      createStepConditionEvaluationDetail,
    };
  }

  function findFailureDetail(createExecutionDetails: { execute: sinon.SinonStub }) {
    return createExecutionDetails.execute
      .getCalls()
      .map((call) => call.args[0] as { detail: string; raw?: string })
      .find((args) => args.raw?.includes('Invalid raw JSON body'));
  }

  function buildCommand(env: Record<string, string> = { name: 'Development', type: 'dev' }) {
    return SendMessageChannelCommand.create({
      environmentId: 'env_1',
      organizationId: 'org_1',
      userId: 'user_1',
      identifier: 'wf-identifier',
      payload: {},
      overrides: {},
      step: {
        _id: 'step_tpl_1',
        stepId: 'http-step',
        template: { type: 'http_request' },
      } as never,
      transactionId: 'tx_1',
      notificationId: 'notification_1',
      subscriberId: 'subscriber_1',
      _subscriberId: 'subscriber_1',
      jobId: 'http_job_1',
      job: {
        _id: 'http_job_1',
        _parentId: 'digest_job_1',
        _environmentId: 'env_1',
        _organizationId: 'org_1',
        _notificationId: 'notification_1',
        _templateId: 'tpl_1',
        subscriberId: 'subscriber_1',
        _subscriberId: 'subscriber_1',
        transactionId: 'tx_1',
        identifier: 'wf-identifier',
        type: 'http_request',
        step: { stepId: 'http-step', template: { type: 'http_request' } },
      } as never,
      tags: [],
      contextKeys: [],
      _templateId: 'tpl_1',
      workflow: {
        _id: 'tpl_1',
        origin: 'novu-cloud',
        name: 'Workflow Actual Name',
        description: 'A test workflow',
        tags: ['test'],
        triggers: [{ identifier: 'wf-identifier' }],
      } as never,
      compileContext: {
        subscriber: { subscriberId: 'subscriber_1' },
        payload: {},
        step: {
          digest: false,
          events: undefined,
          total_count: undefined,
        },
        env,
      } as never,
      bridgeData: null,
      environment: { _id: 'env_1' } as never,
    } as never);
  }

  afterEach(() => {
    sinon.restore();
  });

  it('compiles steps.digest-step.eventCount into the HTTP request body', async () => {
    const { usecase, httpClientService, executeBridgeJob } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      body: '{"eventCount":{{steps.digest-step.eventCount}}}',
    });

    const result = await usecase.execute(buildCommand());

    expect(executeBridgeJob.buildStepsMap.calledOnce).to.equal(true);
    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const requestArgs = httpClientService.request.firstCall.args[0];
    expect(requestArgs.body).to.deep.equal({ eventCount: 2 });
  });

  it('signs the request with every active secret key, original key first', async () => {
    const { usecase, httpClientService } = buildUsecase(
      {
        url: 'https://example.com/webhook',
        method: 'POST',
        body: '{"ok":true}',
      },
      false,
      ['original-key', 'rotated-key']
    );

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const requestArgs = httpClientService.request.firstCall.args[0];
    const header = requestArgs.headers['novu-signature'] as string;
    const [timestampPart, first, second, extra] = header.split(',');
    const timestamp = timestampPart.slice(2);
    const signedPayload = `${timestamp}.${JSON.stringify(requestArgs.body)}`;
    const hmacFor = (secretKey: string) => createHmac('sha256', secretKey).update(signedPayload).digest('hex');

    expect(extra).to.equal(undefined);
    expect(first).to.equal(`v1=${hmacFor('original-key')}`);
    expect(second).to.equal(`v1=${hmacFor('rotated-key')}`);
  });

  it('uses the condition evaluation detail instead of a generic bridge skip detail when tracing succeeds', async () => {
    const { usecase, createExecutionDetails, createStepConditionEvaluationDetail } = buildUsecase(
      {
        url: 'https://example.com/webhook',
        method: 'POST',
        skip: { '==': [{ var: 'payload.tier' }, 'pro'] },
      },
      true
    );

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SKIPPED);
    expect(createStepConditionEvaluationDetail.execute.calledOnce).to.equal(true);
    expect(createStepConditionEvaluationDetail.execute.firstCall.args[0].passed).to.equal(false);
    expect(createExecutionDetails.execute.called).to.equal(false);
  });

  it('keeps the generic bridge skip detail when condition evaluation tracing is disabled', async () => {
    const { usecase, createExecutionDetails } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      skip: { '==': [{ var: 'payload.tier' }, 'pro'] },
    });

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SKIPPED);
    expect(createExecutionDetails.execute.calledOnce).to.equal(true);
  });

  it('compiles steps.digest-step.events into the HTTP request body', async () => {
    const { usecase, httpClientService } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      body: '{"events":{{steps.digest-step.events}}}',
    });

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const requestArgs = httpClientService.request.firstCall.args[0];
    expect(requestArgs.body).to.deep.equal({
      events: buildDigestStepsMap()['digest-step'].events,
    });
  });

  it('compiles digest summary helpers into headers and URL templates', async () => {
    const { usecase, httpClientService } = buildUsecase({
      url: 'https://example.com/{{steps.digest-step.countSummary}}',
      method: 'POST',
      headers: [{ key: 'X-Digest-Summary', value: '{{steps.digest-step.sentenceSummary}}' }],
      body: '{"summary":"{{steps.digest-step.countSummary}}"}',
    });

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const requestArgs = httpClientService.request.firstCall.args[0];
    expect(requestArgs.url).to.equal('https://example.com/2 notifications');
    expect(requestArgs.headers['X-Digest-Summary']).to.equal('Ada, Grace');
    expect(requestArgs.body).to.deep.equal({ summary: '2 notifications' });
  });

  it('records an execution detail when the compiled body cannot be repaired into valid JSON', async () => {
    const { usecase, httpClientService, createExecutionDetails } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      body: '{"order":{"lines":[{"item":{"sku" }}]}}',
    });

    const result = (await usecase.execute(buildCommand())) as SendMessageResultFailed;

    expect(result.status).to.equal(SendMessageStatus.FAILED);
    expect(result.shouldHalt).to.equal(true);
    expect(httpClientService.request.called).to.equal(false);

    const failureDetail = findFailureDetail(createExecutionDetails);
    expect(failureDetail, 'expected a failed execution detail for the unrepairable body').to.not.equal(undefined);

    const raw = JSON.parse(failureDetail?.raw ?? '{}');
    expect(raw.error).to.contain('Colon expected');
    expect(raw.bodyExcerpt).to.contain('"sku"');
    expect(raw.hint).to.be.a('string');
  });

  it('does not halt the chain for an unrepairable body when continueOnFailure is enabled', async () => {
    const { usecase, createExecutionDetails } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      continueOnFailure: true,
      body: '{"order":{"lines":[{"item":{"sku" }}]}}',
    });

    const result = (await usecase.execute(buildCommand())) as SendMessageResultFailed;

    expect(result.status).to.equal(SendMessageStatus.FAILED);
    expect(result.shouldHalt).to.equal(false);
    expect(findFailureDetail(createExecutionDetails)).to.not.equal(undefined);
  });

  it('masks rendered environment variable secrets out of the persisted excerpt', async () => {
    const secret = 'sk_live_51NQpZmKq7xTvR3wY';
    const { usecase, createExecutionDetails } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      body: '{"token":"{{env.PARTNER_API_KEY}}","tier":"{{env.type}}","order":{"sku" }}',
    });

    const result = await usecase.execute(buildCommand({ name: 'Production', type: 'prod', PARTNER_API_KEY: secret }));

    expect(result.status).to.equal(SendMessageStatus.FAILED);

    const raw = JSON.parse(findFailureDetail(createExecutionDetails)?.raw ?? '{}');
    expect(raw.bodyExcerpt, 'the excerpt must not carry the decrypted env secret').to.not.contain(secret);
    expect(raw.bodyExcerpt).to.contain(SECRET_MASK);
    // System env values are not secrets, and masking them would gut the excerpt.
    expect(raw.bodyExcerpt).to.contain('"tier":"prod"');
    expect(raw.bodyExcerpt).to.contain('"order":{"sku" }');
  });

  it('leaves the excerpt out for a run with sensitive fields, since invalid JSON cannot be filtered', async () => {
    const { usecase, createExecutionDetails } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      body: '{"order":{"lines":[{"item":{"sku" }}]}}',
    });
    const command = buildCommand();
    command.job.sensitiveFields = ['otp'];

    await usecase.execute(command);

    const raw = JSON.parse(findFailureDetail(createExecutionDetails)?.raw ?? '{}');
    expect(raw.error).to.contain('Colon expected');
    expect(raw.hint).to.be.a('string');
    expect(raw).to.not.have.property('bodyExcerpt');
  });

  describe('the log of a non-object response', () => {
    const URL_WITH_TOKEN = 'https://example.com/orders?token=tok_4821&user%5Btoken%5D=tok_4821&page=2';

    async function runWithListResponse(sensitiveFields?: string[]) {
      const { usecase, httpClientService, createExecutionDetails } = buildUsecase({
        url: URL_WITH_TOKEN,
        method: 'GET',
      });
      httpClientService.request.resolves({ statusCode: 200, body: '[1,2]', headers: {} });
      const command = buildCommand();
      command.job.sensitiveFields = sensitiveFields;

      const result = await usecase.execute(command);
      const log = createExecutionDetails.execute
        .getCalls()
        .map((call) => call.args[0] as { detail: string; raw: string })
        .find(({ detail }) => detail === DetailEnum.ACTION_STEP_NON_OBJECT_RESPONSE);

      return {
        result,
        raw: JSON.parse(log?.raw ?? '{}'),
        requestedUrl: httpClientService.request.firstCall.args[0].url,
      };
    }

    it('holds [filtered] for the matching query values, while the request goes to the real URL', async () => {
      const { result, raw, requestedUrl } = await runWithListResponse(['token']);

      const filteredUrl = `https://example.com/orders?token=${FILTERED_VALUE}&user%5Btoken%5D=${FILTERED_VALUE}&page=2`;
      expect(raw.url).to.equal(filteredUrl);
      expect(raw.message).to.contain(`The endpoint at "${filteredUrl}" returned a non-object response (type: array).`);
      expect(raw.message).to.not.contain('tok_4821');
      expect(raw.receivedType).to.equal('array');
      expect(requestedUrl).to.equal(URL_WITH_TOKEN);
      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    });

    it('keeps the URL when no parameter matches, or the run has no sensitive fields', async () => {
      for (const sensitiveFields of [['otp'], [], undefined]) {
        const { raw } = await runWithListResponse(sensitiveFields);

        expect(raw).to.deep.equal({
          message: `The endpoint at "${URL_WITH_TOKEN}" returned a non-object response (type: array). Subsequent steps that reference this step's output may fail because the framework expects a JSON object. Configure the endpoint to return a JSON object to avoid this issue.`,
          url: URL_WITH_TOKEN,
          receivedType: 'array',
        });
      }
    });
  });

  it('runs the HTTP step when a workflow.name skip condition matches', async () => {
    const { usecase, httpClientService, createStepConditionEvaluationDetail } = buildUsecase(
      {
        url: 'https://example.com/webhook',
        method: 'POST',
        body: '{"ok":true}',
        skip: { '==': [{ var: 'workflow.name' }, 'Workflow Actual Name'] },
      },
      true
    );

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(httpClientService.request.calledOnce).to.equal(true);
    expect(createStepConditionEvaluationDetail.execute.firstCall.args[0].passed).to.equal(true);
    expect(createStepConditionEvaluationDetail.execute.firstCall.args[0].evaluatedValues).to.deep.equal({
      'workflow.name': 'Workflow Actual Name',
    });
  });

  it('skips the HTTP step when a workflow.name skip condition does not match', async () => {
    const { usecase, httpClientService, createStepConditionEvaluationDetail } = buildUsecase(
      {
        url: 'https://example.com/webhook',
        method: 'POST',
        skip: { '==': [{ var: 'workflow.name' }, 'Pawan'] },
      },
      true
    );

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SKIPPED);
    expect(httpClientService.request.called).to.equal(false);
    expect(createStepConditionEvaluationDetail.execute.firstCall.args[0].passed).to.equal(false);
    expect(createStepConditionEvaluationDetail.execute.firstCall.args[0].evaluatedValues).to.deep.equal({
      'workflow.name': 'Workflow Actual Name',
    });
  });

  it('resolves workflow.workflowId from the trigger identifier in skip conditions', async () => {
    const { usecase, httpClientService, createStepConditionEvaluationDetail } = buildUsecase(
      {
        url: 'https://example.com/webhook',
        method: 'POST',
        body: '{"ok":true}',
        skip: { '==': [{ var: 'workflow.workflowId' }, 'wf-identifier'] },
      },
      true
    );

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);
    expect(httpClientService.request.calledOnce).to.equal(true);
    expect(createStepConditionEvaluationDetail.execute.firstCall.args[0].evaluatedValues).to.deep.equal({
      'workflow.workflowId': 'wf-identifier',
    });
  });

  it('compiles workflow.name into the HTTP request body', async () => {
    const { usecase, httpClientService } = buildUsecase({
      url: 'https://example.com/webhook',
      method: 'POST',
      body: '{"workflowName":"{{ workflow.name }}"}',
    });

    const result = await usecase.execute(buildCommand());

    expect(result.status).to.equal(SendMessageStatus.SUCCESS);

    const requestArgs = httpClientService.request.firstCall.args[0];
    expect(requestArgs.body).to.deep.equal({ workflowName: 'Workflow Actual Name' });
  });

  describe('a response over the stored size', () => {
    const largeResponse = JSON.stringify({ user: { otp: '482913' }, blob: 'x'.repeat(12_000) });

    function buildLargeResponseUsecase(controls: Record<string, unknown> = {}) {
      const built = buildUsecase({ url: 'https://example.com/webhook', method: 'GET', ...controls });
      built.httpClientService.request.resolves({ statusCode: 200, body: largeResponse, headers: {} });

      return built;
    }

    function buildCommandWithSensitiveFields() {
      const command = buildCommand();
      command.job.sensitiveFields = ['otp'];

      return command;
    }

    function findRaw(createExecutionDetails: { execute: sinon.SinonStub }, detail: DetailEnum): string | undefined {
      return createExecutionDetails.execute
        .getCalls()
        .map((call) => call.args[0] as { detail: string; raw?: string })
        .find((args) => args.detail === detail)?.raw;
    }

    it("stores the step's result with the run's sensitive values filtered before it is truncated", async () => {
      const { usecase, createExecutionDetails } = buildLargeResponseUsecase();

      const result = await usecase.execute(buildCommandWithSensitiveFields());

      expect(result.status).to.equal(SendMessageStatus.SUCCESS);
      const raw = findRaw(createExecutionDetails, DetailEnum.STEP_PROCESSED);
      expect(raw).to.include('"otp":"[filtered]"');
      expect(raw).to.not.include('482913');
      expect(raw?.endsWith('... [truncated]')).to.equal(true);
    });

    it('stores a response that failed schema validation with its sensitive values filtered too', async () => {
      const { usecase, createExecutionDetails } = buildLargeResponseUsecase({
        enforceSchemaValidation: true,
        responseBodySchema: { type: 'object', required: ['orderId'] },
      });

      const result = await usecase.execute(buildCommandWithSensitiveFields());

      expect(result.status).to.equal(SendMessageStatus.FAILED);
      const raw = findRaw(createExecutionDetails, DetailEnum.RESPONSE_SCHEMA_VALIDATION_FAILED);
      expect(raw).to.include('"otp":"[filtered]"');
      expect(raw).to.not.include('482913');
    });

    it('keeps the values of a run without sensitive fields', async () => {
      const { usecase, createExecutionDetails } = buildLargeResponseUsecase();

      await usecase.execute(buildCommand());

      expect(findRaw(createExecutionDetails, DetailEnum.STEP_PROCESSED)).to.include('"otp":"482913"');
    });
  });
});
