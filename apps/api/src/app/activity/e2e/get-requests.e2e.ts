import { Novu } from '@novu/api';
import {
  LogRepository,
  RequestLog,
  RequestLogRepository,
  RequestLogSource,
  RequestLogSourceEnum,
} from '@novu/application-generic';
import { ApiServiceLevelEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';
import { format, isAfter, subDays, subHours } from 'date-fns';
import { generateTransactionId } from '../../shared/helpers';
import { initNovuClassSdk } from '../../shared/helpers/e2e/sdk/e2e-sdk.helper';
import { RequestLogResponseDto } from '../dtos/get-requests.response.dto';

describe('Activity - /activity/requests (GET) #novu-v2', () => {
  let session: UserSession;
  let novuClient: Novu;
  let requestLogRepository: RequestLogRepository;

  beforeEach(async () => {
    session = new UserSession();
    await session.initialize();
    novuClient = initNovuClassSdk(session);
    requestLogRepository = session.testServer?.getService(RequestLogRepository);
  });

  function buildRequestLog(createdAt: Date): Omit<RequestLog, 'id' | 'expires_at'> {
    return {
      user_id: session.user._id,
      environment_id: session.environment._id,
      organization_id: session.organization._id,
      transaction_id: generateTransactionId(),
      status_code: 200,
      created_at: LogRepository.formatDateTime64(createdAt) as any,
      path: '/test-path',
      url: '/test-url',
      url_pattern: '/test-url-pattern/:id',
      hostname: 'localhost',
      method: 'GET',
      ip: '127.0.0.1',
      user_agent: 'test-agent',
      request_body: '{}',
      response_body: '{}',
      auth_type: 'ApiKey',
      duration_ms: 42,
      source: RequestLogSourceEnum.HTTP,
      api_key_last4: session.apiKey.slice(-4),
    };
  }

  async function seedRequestLogs(requestLogs: Omit<RequestLog, 'id' | 'expires_at'>[]) {
    await requestLogRepository.createMany(requestLogs, {
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      userId: session.user._id,
    });
  }

  it('should return a list of http logs', async () => {
    const requestLog: Omit<RequestLog, 'id' | 'expires_at'> = {
      user_id: session.user._id,
      environment_id: session.environment._id,
      organization_id: session.organization._id,
      transaction_id: generateTransactionId(),
      status_code: 200,
      created_at: format(new Date(), 'yyyy-MM-dd HH:mm:ss') as any,
      path: '/test-path',
      url: '/test-url',
      url_pattern: '/test-url-pattern/:id',
      hostname: 'localhost',
      method: 'GET',
      ip: '127.0.0.1',
      user_agent: 'test-agent',
      request_body: '{}',
      response_body: '{}',
      auth_type: 'ApiKey',
      duration_ms: 42,
      source: RequestLogSourceEnum.HTTP,
      api_key_last4: session.apiKey.slice(-4),
    };

    await requestLogRepository.createMany([requestLog, requestLog], {
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      userId: session.user._id,
    });

    const { body } = await session.testAgent.get('/v1/activity/requests').expect(200);

    expect(body.data.length).to.be.equal(2);
    expect(body.total).to.be.equal(2);
    expect(body.pageSize).to.be.equal(10);

    const expectedLog = normalizeRequestLogForTesting({
      id: 'req_123',
      createdAt: new Date(`${requestLog.created_at} UTC`).toISOString(),
      method: requestLog.method,
      path: requestLog.path,
      transactionId: requestLog.transaction_id,
      apiKeyLast4: requestLog.api_key_last4,
      requestBody: requestLog.request_body,
      responseBody: requestLog.response_body,
      url: requestLog.url,
      urlPattern: requestLog.url_pattern,
      hostname: requestLog.hostname,
      ip: requestLog.ip,
      userAgent: requestLog.user_agent,
      authType: requestLog.auth_type,
      durationMs: requestLog.duration_ms,
      userId: requestLog.user_id,
      organizationId: requestLog.organization_id,
      environmentId: requestLog.environment_id,
      statusCode: requestLog.status_code,
      source: requestLog.source as RequestLogSource,
    });
    const responseLog = normalizeRequestLogForTesting(body.data[0]);
    expect(responseLog).to.deep.equal(expectedLog);
  });

  it('should filter http logs by url, transaction id, and created time', async () => {
    const baseRequestLog: Omit<RequestLog, 'id' | 'expires_at' | 'status_code' | 'url'> = {
      user_id: session.user._id,
      environment_id: session.environment._id,
      organization_id: session.organization._id,
      transaction_id: generateTransactionId(),
      created_at: format(new Date(), 'yyyy-MM-dd HH:mm:ss') as any,
      path: '/test-path',
      url_pattern: '/test-url-pattern/:id',
      hostname: 'localhost',
      method: 'GET',
      ip: '127.0.0.1',
      user_agent: 'test-agent',
      request_body: '{}',
      response_body: '{}',
      auth_type: 'ApiKey',
      duration_ms: 42,
      source: RequestLogSourceEnum.HTTP,
      api_key_last4: session.apiKey.slice(-4),
    };

    // Create logs with different status codes, URLs, transaction IDs, and timestamps
    const transactionId1 = generateTransactionId();
    const transactionId2 = generateTransactionId();
    const currentTime = new Date();
    const threeHoursAgo = subHours(currentTime, 3);

    const log200Api = {
      ...baseRequestLog,
      status_code: 200,
      url: '/api/workflows',
      transaction_id: transactionId1,
      created_at: LogRepository.formatDateTime64(currentTime) as any,
    };
    const log404Api = {
      ...baseRequestLog,
      status_code: 404,
      url: '/api/notifications',
      transaction_id: transactionId1,
      created_at: LogRepository.formatDateTime64(currentTime) as any,
    };
    const log500Api = {
      ...baseRequestLog,
      status_code: 500,
      url: '/api/users',
      transaction_id: transactionId2,
      created_at: LogRepository.formatDateTime64(threeHoursAgo) as any,
    };
    const log200Auth = {
      ...baseRequestLog,
      status_code: 200,
      url: '/auth/login',
      transaction_id: transactionId2,
      created_at: LogRepository.formatDateTime64(threeHoursAgo) as any,
    };

    await requestLogRepository.createMany([log200Api, log404Api, log500Api, log200Auth], {
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      userId: session.user._id,
    });

    // Test 1: Filter by status codes 200 and 404
    const statusFilterResponse = await session.testAgent
      .get('/v1/activity/requests')
      .query({ statusCodes: [200, 404] })
      .expect(200);

    expect(statusFilterResponse.body.data.length, 'statusFilterResponse.body.data.length').to.be.equal(3);
    expect(statusFilterResponse.body.total, 'statusFilterResponse.body.total').to.be.equal(3);

    const statusCodes = statusFilterResponse.body.data.map((log: RequestLogResponseDto) => log.statusCode);
    expect(statusCodes.length, 'statusCodes.length').to.be.equal(3);
    expect(statusCodes, 'statusCodes').to.include.members([200, 404]);

    // Test 2: Filter by URL containing 'api'
    const urlFilterResponse = await session.testAgent.get('/v1/activity/requests').query({ url: 'api' }).expect(200);

    expect(urlFilterResponse.body.data.length, 'urlFilterResponse.body.data.length').to.be.equal(3);
    expect(urlFilterResponse.body.total, 'urlFilterResponse.body.total').to.be.equal(3);

    const urls = urlFilterResponse.body.data.map((log: RequestLogResponseDto) => log.url);
    urls.forEach((url: string) => {
      expect(url).to.include('api');
    });

    // Test 3: Combine filters - status codes 200,404 AND URL containing 'workflows'
    const combinedFilterResponse = await session.testAgent
      .get('/v1/activity/requests')
      .query({ statusCodes: [200, 404], url: 'workflows' })
      .expect(200);

    expect(combinedFilterResponse.body.data.length).to.be.equal(1);
    expect(combinedFilterResponse.body.total).to.be.equal(1);

    const combinedResult = combinedFilterResponse.body.data[0];
    expect(combinedResult.statusCode).to.be.equal(200);
    expect(combinedResult.url).to.include('workflows');

    // Test 4: Filter by transaction ID
    const transactionFilterResponse = await session.testAgent
      .get('/v1/activity/requests')
      .query({ transactionId: transactionId1 })
      .expect(200);

    expect(transactionFilterResponse.body.data.length).to.be.equal(2);
    expect(transactionFilterResponse.body.total).to.be.equal(2);

    const transactionIds = transactionFilterResponse.body.data.map((log: RequestLogResponseDto) => log.transactionId);
    transactionIds.forEach((txId: string) => {
      expect(txId).to.be.equal(transactionId1);
    });

    // Verify the correct logs are returned for transactionId1
    const returnedStatusCodes = transactionFilterResponse.body.data.map((log: RequestLogResponseDto) => log.statusCode);
    expect(returnedStatusCodes).to.include.members([200, 404]);

    // Test 5: Filter by createdGte (last 2 hours) - should only return recent logs
    const twoHoursAgoTimestamp = subHours(currentTime, 2).getTime();
    const createdFilterResponse = await session.testAgent
      .get('/v1/activity/requests')
      .query({ createdGte: twoHoursAgoTimestamp })
      .expect(200);

    expect(createdFilterResponse.body.data.length).to.be.equal(2);
    expect(createdFilterResponse.body.total).to.be.equal(2);

    // Verify only recent logs (within last 2 hours) are returned
    const recentCreatedAt = createdFilterResponse.body.data.map(
      (log: RequestLogResponseDto) => new Date(log.createdAt)
    );
    const twoHoursAgo = subHours(currentTime, 2);
    expect(isAfter(recentCreatedAt[0], twoHoursAgo)).to.be.true;
    expect(isAfter(recentCreatedAt[1], twoHoursAgo)).to.be.true;
  });

  it('should filter requests by source', async () => {
    const baseRequestLog: Omit<RequestLog, 'id' | 'expires_at' | 'source' | 'transaction_id'> = {
      user_id: session.user._id,
      environment_id: session.environment._id,
      organization_id: session.organization._id,
      status_code: 200,
      created_at: format(new Date(), 'yyyy-MM-dd HH:mm:ss') as any,
      path: '/test-path',
      url: '/test-url',
      url_pattern: '/test-url-pattern/:id',
      hostname: 'localhost',
      method: 'GET',
      ip: '127.0.0.1',
      user_agent: 'test-agent',
      request_body: '{}',
      response_body: '{}',
      auth_type: 'ApiKey',
      duration_ms: 42,
      api_key_last4: session.apiKey.slice(-4),
    };

    const httpLog = { ...baseRequestLog, transaction_id: generateTransactionId(), source: RequestLogSourceEnum.HTTP };
    const inboundLog = {
      ...baseRequestLog,
      transaction_id: generateTransactionId(),
      method: 'INBOUND',
      source: RequestLogSourceEnum.INBOUND_EMAIL,
    };

    await requestLogRepository.createMany([httpLog, inboundLog], {
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      userId: session.user._id,
    });

    const inboundResponse = await session.testAgent
      .get('/v1/activity/requests')
      .query({ source: RequestLogSourceEnum.INBOUND_EMAIL })
      .expect(200);

    expect(inboundResponse.body.data.length).to.be.at.least(1);
    expect(inboundResponse.body.data.every((row) => row.source === RequestLogSourceEnum.INBOUND_EMAIL)).to.be.true;
    const inboundRow = inboundResponse.body.data.find((row) => row.transactionId === inboundLog.transaction_id);
    expect(inboundRow).to.exist;
    expect(inboundRow.method).to.be.equal('INBOUND');

    const httpResponse = await session.testAgent
      .get('/v1/activity/requests')
      .query({ source: RequestLogSourceEnum.HTTP })
      .expect(200);

    expect(httpResponse.body.data.length).to.be.at.least(1);
    expect(httpResponse.body.data.every((row) => row.source === RequestLogSourceEnum.HTTP)).to.be.true;
    const httpRow = httpResponse.body.data.find((row) => row.transactionId === httpLog.transaction_id);
    expect(httpRow).to.exist;

    const rejectedResponse = await session.testAgent
      .get('/v1/activity/requests')
      .query({ source: 'not-a-valid-source' });

    expect(rejectedResponse.status).to.be.equal(422);
  });

  it('should filter requests by endpoint, method and secret key ending', async () => {
    const triggerLog = {
      ...buildRequestLog(new Date()),
      url_pattern: '/v1/events/trigger',
      method: 'POST',
      api_key_last4: 'aaaa',
    };
    const bulkTriggerLog = {
      ...buildRequestLog(new Date()),
      url_pattern: '/v1/events/trigger/bulk',
      method: 'POST',
      api_key_last4: 'bbbb',
    };
    const subscriberLog = {
      ...buildRequestLog(new Date()),
      url_pattern: '/v2/subscribers/:subscriberId',
      method: 'GET',
      api_key_last4: 'aaaa',
      transaction_id: '',
    };
    const underscoreLog = {
      ...buildRequestLog(new Date()),
      url_pattern: '/v1/test_endpoint',
      method: 'DELETE',
      api_key_last4: 'cccc',
    };
    await seedRequestLogs([triggerLog, bulkTriggerLog, subscriberLog, underscoreLog]);

    async function listRequests(query: Record<string, string>): Promise<RequestLogResponseDto[]> {
      const { body } = await session.testAgent.get('/v1/activity/requests').query(query).expect(200);
      expect(body.total, JSON.stringify(query)).to.equal(body.data.length);

      return body.data;
    }

    const byEndpoint = await listRequests({ endpoint: 'events/trigger' });
    expect(byEndpoint.map((log) => log.urlPattern)).to.have.members(['/v1/events/trigger', '/v1/events/trigger/bulk']);

    const byUnderscore = await listRequests({ endpoint: '_' });
    expect(
      byUnderscore.map((log) => log.urlPattern),
      'an underscore is not a LIKE wildcard'
    ).to.deep.equal(['/v1/test_endpoint']);

    const byUrlPattern = await listRequests({ urlPattern: '/v1/events/trigger' });
    expect(
      byUrlPattern.map((log) => log.urlPattern),
      'urlPattern stays an exact match'
    ).to.deep.equal(['/v1/events/trigger']);

    const byMethod = await listRequests({ method: 'post' });
    expect(byMethod.map((log) => log.method)).to.deep.equal(['POST', 'POST']);

    const byKeyEnding = await listRequests({ apiKeyLast4: 'aaaa' });
    expect(byKeyEnding.map((log) => log.urlPattern)).to.have.members([
      '/v1/events/trigger',
      '/v2/subscribers/:subscriberId',
    ]);
    expect(byKeyEnding.map((log) => log.apiKeyLast4)).to.deep.equal(['aaaa', 'aaaa']);
    const subscriberRow = byKeyEnding.find((log) => log.urlPattern === '/v2/subscribers/:subscriberId');
    expect(subscriberRow?.transactionId, 'a request without a transaction').to.equal(null);

    const combined = await listRequests({ endpoint: 'trigger', method: 'POST', apiKeyLast4: 'bbbb' });
    expect(combined.map((log) => log.urlPattern)).to.deep.equal(['/v1/events/trigger/bulk']);

    for (const query of [{ method: 'FETCH' }, { apiKeyLast4: 'abc' }, { apiKeyLast4: 'ab%c' }, { endpoint: 'a b' }]) {
      await session.testAgent.get('/v1/activity/requests').query(query).expect(422);
    }
  });

  it('should find a request by one transaction id of a bulk trigger, or by part of an id', async () => {
    const bulkTransactionIds = [generateTransactionId(), generateTransactionId(), generateTransactionId()];
    const bulkTriggerLog = {
      ...buildRequestLog(new Date()),
      url_pattern: '/v1/events/trigger/bulk',
      transaction_id: bulkTransactionIds.join(','),
    };
    const triggerLog = buildRequestLog(new Date());
    await seedRequestLogs([bulkTriggerLog, triggerLog]);

    const { body: byBulkId } = await session.testAgent
      .get('/v1/activity/requests')
      .query({ transactionId: bulkTransactionIds[1] })
      .expect(200);

    expect(byBulkId.total).to.equal(1);
    expect(byBulkId.data[0].transactionId).to.equal(bulkTriggerLog.transaction_id);

    const partialId = triggerLog.transaction_id.slice(4, -2);
    const { body: byPartialId } = await session.testAgent
      .get('/v1/activity/requests')
      .query({ transactionId: partialId })
      .expect(200);

    expect(byPartialId.total, 'a partial id falls back to a contains match').to.equal(1);
    expect(byPartialId.data[0].transactionId).to.equal(triggerLog.transaction_id);
  });

  it("should only return logs inside the plan's retention window when createdGte is omitted", async () => {
    const recentLog = buildRequestLog(new Date());
    const threeDaysOldLog = buildRequestLog(subDays(new Date(), 3));
    await seedRequestLogs([recentLog, threeDaysOldLog]);

    const { body: freeBody } = await session.testAgent.get('/v1/activity/requests').expect(200);

    expect(freeBody.total, 'free plan total').to.be.equal(1);
    expect(freeBody.data.map((log: RequestLogResponseDto) => log.transactionId)).to.deep.equal([
      recentLog.transaction_id,
    ]);

    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);

    const { body: businessBody } = await session.testAgent.get('/v1/activity/requests').expect(200);

    expect(businessBody.total, 'business plan total').to.be.equal(2);
    expect(businessBody.data.map((log: RequestLogResponseDto) => log.transactionId)).to.have.members([
      recentLog.transaction_id,
      threeDaysOldLog.transaction_id,
    ]);
  });

  it("should reject a createdGte older than the plan's retention window", async () => {
    const { body } = await session.testAgent
      .get('/v1/activity/requests')
      .query({ createdGte: subDays(new Date(), 2).getTime() })
      .expect(402);

    expect(body.message).to.contain("exceeds your plan's retention period");

    await session.testAgent
      .get('/v1/activity/requests')
      .query({ createdGte: subHours(new Date(), 2).getTime() })
      .expect(200);

    const { body: aheadBody } = await session.testAgent
      .get('/v1/activity/requests')
      .query({ createdGte: Date.now() + 60 * 1000 })
      .expect(200);

    expect(aheadBody.total, 'a createdGte ahead of the server clock').to.equal(0);
  });

  it("should reject a request log older than the plan's retention window by ID", async () => {
    const threeDaysOldLog = buildRequestLog(subDays(new Date(), 3));
    await seedRequestLogs([threeDaysOldLog]);
    const storedLog = await requestLogRepository.findOne({
      where: {
        enforced: { environmentId: session.environment._id },
        conditions: [{ field: 'transaction_id', operator: '=', value: threeDaysOldLog.transaction_id }],
      },
      select: ['id'],
    });
    const requestId = storedLog.data?.id;
    expect(requestId, 'seeded request log id').to.be.a('string');

    const { body } = await session.testAgent.get(`/v1/activity/requests/${requestId}`).expect(402);

    expect(body.message).to.contain("older than your plan's retention period");

    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);

    const { body: businessBody } = await session.testAgent.get(`/v1/activity/requests/${requestId}`).expect(200);

    expect(businessBody.data.request.transactionId).to.equal(threeDaysOldLog.transaction_id);
    expect(businessBody.data.request.apiKeyLast4).to.equal(session.apiKey.slice(-4));
  });
});

function normalizeRequestLogForTesting(requestLog: RequestLogResponseDto): Omit<RequestLogResponseDto, 'id'> {
  const { id, ...rest } = requestLog;

  return rest;
}
