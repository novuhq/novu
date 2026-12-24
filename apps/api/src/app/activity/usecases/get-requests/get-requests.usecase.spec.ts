import { HttpException, HttpStatus } from '@nestjs/common';
import { createSensitiveFieldMatcher } from '@novu/shared';
import { expect } from 'chai';
import { SinonStub, stub } from 'sinon';
import { RequestLogSensitiveFields } from '../../../shared/services/request-log-sensitive-fields.service';
import { GetRequestsCommand } from './get-requests.command';
import { GetRequests } from './get-requests.usecase';

describe('GetRequests', () => {
  const retentionStart = '2026-11-25T12:00:00.000Z';

  function buildCommand(overrides: Partial<GetRequestsCommand> = {}) {
    return Object.assign(new GetRequestsCommand(), {
      environmentId: 'environment-id',
      organizationId: 'organization-id',
      ...overrides,
    });
  }

  function buildUsecase(
    resolveAfter = stub().resolves(retentionStart),
    requestLogSensitiveFields = { forNote: stub().resolves(undefined) }
  ) {
    const requestLogRepository = {
      find: stub().resolves({ data: [] }),
      count: stub().resolves(0),
    };
    const activityRetentionService = { resolveAfter };

    return {
      usecase: new GetRequests(
        requestLogRepository as never,
        activityRetentionService as never,
        requestLogSensitiveFields as never
      ),
      requestLogRepository,
      requestLogSensitiveFields,
      resolveAfter,
    };
  }

  describe('filtered values', () => {
    const filteredRow = {
      id: 'request-1',
      created_at: '2026-11-26 10:00:00.000',
      url: '/v1/events/trigger?token=[filtered]&page=2&otp=123',
      url_pattern: '/v1/events/trigger',
      request_body: JSON.stringify({ name: 'welcome', payload: { otp: '[filtered]', name: 'Ada' } }),
      response_body: JSON.stringify({ data: { transactionId: 'txn-1' } }),
    };
    const realRow = { ...filteredRow, id: 'request-2', url: '/v1/events/trigger', request_body: '{"otp":"123456"}' };
    const apiKeyRow = {
      ...filteredRow,
      id: 'request-3',
      url: '/v1/subscribers/[filtered]/credentials',
      url_pattern: '/v1/subscribers/:subscriberId/credentials',
      request_body: '',
      response_body: JSON.stringify({
        statusCode: 422,
        message: 'Validation Error',
        path: '/v1/subscribers/[filtered]/credentials',
        errors: { otp: { messages: ['[filtered]'] }, name: { messages: ['name must be a string'] } },
      }),
    };

    it("notes what Filter replaced in each row's bodies and query, reading the words once per request", async () => {
      const { usecase, requestLogRepository, requestLogSensitiveFields } = buildUsecase();
      requestLogRepository.find.resolves({ data: [filteredRow, realRow] });
      requestLogRepository.count.resolves(2);
      requestLogSensitiveFields.forNote.resolves(createSensitiveFieldMatcher(['otp', 'token']));

      const { data } = await usecase.execute(buildCommand());

      expect(requestLogSensitiveFields.forNote.calledOnce).to.equal(true);
      expect(requestLogSensitiveFields.forNote.firstCall.args[0]).to.deep.equal({
        organizationId: 'organization-id',
        environmentId: 'environment-id',
      });
      expect(data[0].redaction).to.deep.equal({
        hidden: [],
        wholeBlocks: [],
        filtered: [
          { path: 'requestBody.payload.otp', word: 'otp' },
          { path: 'url.query.token', word: 'token' },
        ],
      });
      expect(data[1].redaction).to.equal(undefined);
    });

    it("notes an API key row's filtered field errors and route parameters", async () => {
      const { usecase, requestLogRepository, requestLogSensitiveFields } = buildUsecase();
      requestLogRepository.find.resolves({ data: [apiKeyRow] });
      requestLogSensitiveFields.forNote.resolves(createSensitiveFieldMatcher(['otp', 'subscriberId']));

      const { data } = await usecase.execute(buildCommand());

      expect(data[0].redaction?.filtered).to.deep.equal([
        { path: 'responseBody.errors.otp.messages.0', word: 'otp' },
        { path: 'url.params.subscriberId', word: 'subscriberId' },
      ]);
    });

    it('notes nothing while Filter is off', async () => {
      const { usecase, requestLogRepository } = buildUsecase();
      requestLogRepository.find.resolves({ data: [filteredRow] });

      const { data } = await usecase.execute(buildCommand());

      expect(data[0].redaction).to.equal(undefined);
    });

    it("lists the stored rows without the note when the words can't be read, and logs it", async () => {
      const logger = { setContext: stub(), warn: stub() };
      const sensitiveFieldsReader = { getMatcher: stub().rejects(new Error('organization read failed')) };
      const { usecase, requestLogRepository } = buildUsecase(
        undefined,
        new RequestLogSensitiveFields(sensitiveFieldsReader as never, logger as never) as never
      );
      requestLogRepository.find.resolves({ data: [filteredRow] });
      requestLogRepository.count.resolves(1);

      const { data, total } = await usecase.execute(buildCommand());

      expect(total).to.equal(1);
      expect(data[0].id).to.equal('request-1');
      expect(data[0].redaction).to.equal(undefined);
      expect(logger.warn.calledOnce).to.equal(true);
    });
  });

  function findConditions(requestLogRepository: { find: SinonStub }) {
    return requestLogRepository.find.firstCall.args[0].where.conditions;
  }

  function createdAtCondition(requestLogRepository: { find: SinonStub }) {
    return findConditions(requestLogRepository).find((condition) => condition.field === 'created_at');
  }

  it('scopes the list and the count to the organization and the environment', async () => {
    const { usecase, requestLogRepository } = buildUsecase();

    await usecase.execute(buildCommand());

    for (const query of [requestLogRepository.find, requestLogRepository.count]) {
      const { where } = query.firstCall.args[0];

      expect(where.enforced).to.deep.equal({ environmentId: 'environment-id' });
      expect(where.conditions).to.deep.include({ field: 'organization_id', operator: '=', value: 'organization-id' });
    }
  });

  it('matches the endpoint anywhere in the URL pattern, taking LIKE wildcards in it literally', async () => {
    const { usecase, requestLogRepository } = buildUsecase();

    await usecase.execute(buildCommand({ endpoint: 'events_%\\x' }));

    expect(findConditions(requestLogRepository)).to.deep.include({
      field: 'url_pattern',
      operator: 'LIKE',
      value: '%events\\_\\%\\\\x%',
    });
  });

  it('matches the method, the API key ending and the URL pattern exactly', async () => {
    const { usecase, requestLogRepository } = buildUsecase();

    await usecase.execute(buildCommand({ method: 'POST', apiKeyLast4: 'c4f2', urlPattern: '/v1/events/trigger' }));

    expect(findConditions(requestLogRepository)).to.deep.include.members([
      { field: 'method', operator: '=', value: 'POST' },
      { field: 'api_key_last4', operator: '=', value: 'c4f2' },
      { field: 'url_pattern', operator: '=', value: '/v1/events/trigger' },
    ]);
  });

  it('finds a transaction id, single or one of a bulk trigger, among the split transaction ids', async () => {
    const { usecase, requestLogRepository } = buildUsecase();
    requestLogRepository.count.resolves(1);

    const result = await usecase.execute(buildCommand({ transactionId: 'txn_1' }));

    expect(requestLogRepository.find.callCount).to.equal(1);
    expect(requestLogRepository.count.callCount).to.equal(1);
    const conditions = findConditions(requestLogRepository);
    expect(conditions).to.deep.include({ field: 'transaction_ids', operator: 'has', value: 'txn_1' });
    expect(conditions.map((condition) => condition.field)).not.to.include('transaction_id');
    expect(result.total).to.equal(1);
  });

  it('falls back to a partial transaction id match only when no split transaction id equals it', async () => {
    const { usecase, requestLogRepository } = buildUsecase();
    requestLogRepository.count.onSecondCall().resolves(1);

    const result = await usecase.execute(buildCommand({ transactionId: 'txn_%' }));

    expect(requestLogRepository.find.callCount).to.equal(2);
    for (const query of [requestLogRepository.find, requestLogRepository.count]) {
      const { conditions } = query.secondCall.args[0].where;

      expect(conditions).to.deep.include({ field: 'transaction_id', operator: 'LIKE', value: '%txn\\_\\%%' });
      expect(conditions).to.deep.include({ field: 'organization_id', operator: '=', value: 'organization-id' });
      expect(conditions.map((condition) => condition.field)).not.to.include('transaction_ids');
    }
    expect(result.total).to.equal(1);
  });

  it('returns the secret key ending, and null for an empty transaction id or key ending', async () => {
    const { usecase, requestLogRepository } = buildUsecase();
    const row = { id: 'request-id', created_at: '2026-11-26 08:30:00.000', source: 'http' };
    requestLogRepository.find.resolves({
      data: [
        { ...row, transaction_id: '', api_key_last4: 'c4f2' },
        { ...row, transaction_id: 'txn_1,txn_2', api_key_last4: '' },
      ],
    });

    const { data } = await usecase.execute(buildCommand());

    expect(requestLogRepository.find.firstCall.args[0].select).to.include('api_key_last4');
    expect(data.map(({ transactionId, apiKeyLast4 }) => ({ transactionId, apiKeyLast4 }))).to.deep.equal([
      { transactionId: null, apiKeyLast4: 'c4f2' },
      { transactionId: 'txn_1,txn_2', apiKeyLast4: null },
    ]);
  });

  it('limits the logs to the retention window when createdGte is missing', async () => {
    const { usecase, requestLogRepository, resolveAfter } = buildUsecase();

    await usecase.execute(buildCommand());

    expect(resolveAfter.firstCall.args[0]).to.deep.equal({ organizationId: 'organization-id', after: undefined });
    expect(createdAtCondition(requestLogRepository)).to.deep.equal({
      field: 'created_at',
      operator: '>=',
      value: '2026-11-25T12:00:00.000',
    });
  });

  it('checks createdGte, sent in epoch milliseconds, against the retention window', async () => {
    const createdGte = Date.parse('2026-11-26T08:30:00.000Z');
    const { usecase, requestLogRepository, resolveAfter } = buildUsecase(stub().resolves('2026-11-26T08:30:00.000Z'));

    await usecase.execute(buildCommand({ createdGte }));

    expect(resolveAfter.firstCall.args[0]).to.deep.equal({
      organizationId: 'organization-id',
      after: '2026-11-26T08:30:00.000Z',
    });
    expect(createdAtCondition(requestLogRepository)?.value).to.equal('2026-11-26T08:30:00.000');
  });

  it('returns the 402 for a createdGte older than the window without querying ClickHouse', async () => {
    const retentionError = new HttpException('Requested date range exceeds', HttpStatus.PAYMENT_REQUIRED);
    const { usecase, requestLogRepository } = buildUsecase(stub().rejects(retentionError));

    try {
      await usecase.execute(buildCommand({ createdGte: Date.parse('2026-08-01T00:00:00.000Z') }));
      expect.fail('Expected the retention check to reject the range');
    } catch (error) {
      expect(error).to.equal(retentionError);
    }

    expect(requestLogRepository.find.called).to.equal(false);
    expect(requestLogRepository.count.called).to.equal(false);
  });

  it('leaves the logs unbounded when the plan keeps everything', async () => {
    const { usecase, requestLogRepository } = buildUsecase(stub().resolves(undefined));

    await usecase.execute(buildCommand());

    expect(createdAtCondition(requestLogRepository)).to.equal(undefined);
  });

  it('rejects a createdGte outside the range of a date with 400', async () => {
    const { usecase, resolveAfter } = buildUsecase();

    try {
      await usecase.execute(buildCommand({ createdGte: 1e20 }));
      expect.fail('Expected an invalid createdGte');
    } catch (error) {
      expect(error).to.be.instanceOf(HttpException);
      expect((error as HttpException).getStatus()).to.equal(HttpStatus.BAD_REQUEST);
    }

    expect(resolveAfter.called).to.equal(false);
  });
});
