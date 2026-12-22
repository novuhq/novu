import { HttpException, HttpStatus } from '@nestjs/common';
import { createSensitiveFieldMatcher } from '@novu/shared';
import { expect } from 'chai';
import { stub } from 'sinon';
import { RequestLogSensitiveFields } from '../../../shared/services/request-log-sensitive-fields.service';
import { GetRequestCommand } from './get-request.command';
import { GetRequest } from './get-request.usecase';

describe('GetRequest', () => {
  const command = Object.assign(new GetRequestCommand(), {
    environmentId: 'environment-id',
    organizationId: 'organization-id',
    requestId: 'request-id',
    includeRawTraces: true,
  });

  const trace = {
    id: 'trace-1',
    created_at: '2026-11-20 10:00:00.100',
    event_type: 'workflow_execution_failed',
    title: 'Workflow execution failed',
    message: 'Provider rejected the request',
    raw_data: '{"config":{"headers":{"api-key":"provider-secret"}}}',
    status: 'error',
    entity_type: 'request',
    entity_id: 'request-id',
    organization_id: 'organization-id',
    environment_id: 'environment-id',
    user_id: null,
    external_subscriber_id: 'user_123',
    subscriber_id: null,
  };

  function buildUsecase(
    assertWithinRetention = stub().resolves(),
    requestLogSensitiveFields = { forNote: stub().resolves(undefined) }
  ) {
    const requestLogRepository = {
      findOne: stub().resolves({
        data: {
          id: 'request-id',
          created_at: '2026-11-20 10:00:00.000',
          url: 'https://api.novu.co/v1/events/trigger',
          url_pattern: '/v1/events/trigger',
          method: 'POST',
          status_code: 201,
          path: '/v1/events/trigger',
          transaction_id: '',
          api_key_last4: 'c4f2',
        },
      }),
    };
    const traceLogRepository = { find: stub().resolves({ data: [trace] }) };
    const activityRetentionService = { assertWithinRetention };

    return {
      usecase: new GetRequest(
        requestLogRepository as never,
        traceLogRepository as never,
        activityRetentionService as never,
        requestLogSensitiveFields as never
      ),
      requestLogRepository,
      requestLogSensitiveFields,
      traceLogRepository,
      assertWithinRetention,
    };
  }

  it("notes the value a payload schema error lists by its field's name, with the organization's current words", async () => {
    const { usecase, requestLogRepository, requestLogSensitiveFields } = buildUsecase();
    const { data } = await requestLogRepository.findOne();
    const errorBody = {
      statusCode: 400,
      ctx: {
        errors: [
          { field: 'name', value: 42 },
          { field: 'user.otp', message: 'must be string', value: '[filtered]' },
        ],
      },
    };
    requestLogRepository.findOne.resolves({ data: { ...data, response_body: JSON.stringify(errorBody) } });
    requestLogSensitiveFields.forNote.resolves(createSensitiveFieldMatcher(['otp']));

    const { request } = await usecase.execute(command);

    expect(request.redaction?.filtered).to.deep.equal([{ path: 'responseBody.ctx.errors.1.value', word: 'otp' }]);
    expect(requestLogSensitiveFields.forNote.firstCall.args[0]).to.deep.equal({
      organizationId: 'organization-id',
      environmentId: 'environment-id',
    });
  });

  it("returns the stored request without the note when the words can't be read, and logs it", async () => {
    const logger = { setContext: stub(), warn: stub() };
    const sensitiveFieldsReader = { getMatcher: stub().rejects(new Error('organization read failed')) };
    const { usecase } = buildUsecase(
      undefined,
      new RequestLogSensitiveFields(sensitiveFieldsReader as never, logger as never) as never
    );

    const { request, traces } = await usecase.execute(command);

    expect(request.id).to.equal('request-id');
    expect(request.redaction).to.equal(undefined);
    expect(traces).to.have.length(1);
    expect(logger.warn.calledOnce).to.equal(true);
  });

  it('scopes the request and its traces to the organization and the environment', async () => {
    const { usecase, requestLogRepository, traceLogRepository } = buildUsecase();

    await usecase.execute(command);

    for (const query of [requestLogRepository.findOne, traceLogRepository.find]) {
      const { where } = query.firstCall.args[0];

      expect(where.enforced).to.deep.equal({ environmentId: 'environment-id' });
      expect(where.conditions).to.deep.include({ field: 'organization_id', operator: '=', value: 'organization-id' });
    }
  });

  it('returns the secret key ending, and null for an empty transaction id', async () => {
    const { usecase, requestLogRepository } = buildUsecase();

    const { request } = await usecase.execute(command);

    expect(requestLogRepository.findOne.firstCall.args[0].select).to.include('api_key_last4');
    expect(request).to.include({ apiKeyLast4: 'c4f2', transactionId: null });
  });

  it('keeps raw trace data only when the caller may read it', async () => {
    const { usecase } = buildUsecase();

    const withRaw = await usecase.execute(command);
    const withoutRaw = await usecase.execute(
      Object.assign(new GetRequestCommand(), command, { includeRawTraces: false })
    );

    expect(withRaw.traces[0].rawData).to.equal(trace.raw_data);
    expect(withoutRaw.traces[0]).to.include({ title: 'Workflow execution failed', rawData: '' });
  });

  it("checks the request's creation time against the plan's retention window", async () => {
    const { usecase, assertWithinRetention } = buildUsecase();

    await usecase.execute(command);

    expect(assertWithinRetention.firstCall.args[0]).to.deep.equal({
      organizationId: 'organization-id',
      createdAt: new Date('2026-11-20T10:00:00.000Z'),
    });
  });

  it('returns the 402 for a request older than the window without reading its traces', async () => {
    const retentionError = new HttpException('older than your plan', HttpStatus.PAYMENT_REQUIRED);
    const { usecase, traceLogRepository } = buildUsecase(stub().rejects(retentionError));

    try {
      await usecase.execute(command);
      expect.fail('Expected the retention check to reject the request');
    } catch (error) {
      expect(error).to.equal(retentionError);
    }

    expect(traceLogRepository.find.called).to.equal(false);
  });
});
