import { LogRepository, RequestLog, RequestLogRepository, RequestLogSourceEnum } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import { ApiServiceLevelEnum } from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

/**
 * Filter is on for every test: Enterprise loaded, the rollout flag, an Enterprise organization, RBAC, and the words
 * `otp` and `token`. It applies in Production only.
 */
describe('Activity requests - values Filter replaced #novu-v2', () => {
  const savedEnv = {
    NOVU_ENTERPRISE: process.env.NOVU_ENTERPRISE,
    IS_SELF_HOSTED: process.env.IS_SELF_HOSTED,
    IS_DATA_PRIVACY_ENABLED: process.env.IS_DATA_PRIVACY_ENABLED,
    IS_RBAC_ENABLED: process.env.IS_RBAC_ENABLED,
  };
  let session: UserSession;

  beforeEach(async () => {
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.IS_SELF_HOSTED;
    process.env.IS_DATA_PRIVACY_ENABLED = 'true';
    process.env.IS_RBAC_ENABLED = 'true';

    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
    await new CommunityOrganizationRepository().update(
      { _id: session.organization._id },
      { $set: { dataPrivacySettings: { filter: { enabled: true }, sensitiveFields: ['otp', 'token'] } } }
    );
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });

  async function seedFilteredRequest() {
    const requestLog: Omit<RequestLog, 'id' | 'expires_at'> = {
      user_id: session.user._id,
      environment_id: session.environment._id,
      organization_id: session.organization._id,
      transaction_id: 'txn_filtered',
      status_code: 201,
      created_at: LogRepository.formatDateTime64(new Date()) as never,
      path: '/v1/events/trigger',
      url: '/v1/events/trigger?token=[filtered]&page=2',
      url_pattern: '/v1/events/trigger',
      hostname: 'localhost',
      method: 'POST',
      ip: '127.0.0.1',
      user_agent: 'test-agent',
      request_body: JSON.stringify({ name: 'welcome', payload: { otp: '[filtered]', name: 'Ada' } }),
      response_body: JSON.stringify({ data: { transactionId: 'txn_filtered' } }),
      auth_type: 'ApiKey',
      duration_ms: 42,
      source: RequestLogSourceEnum.HTTP,
      api_key_last4: session.apiKey.slice(-4),
    };

    await session.testServer?.getService(RequestLogRepository).createMany([requestLog], {
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      userId: session.user._id,
    });
  }

  it('notes the body values and query parameters Filter replaced, in the list and by ID', async () => {
    await session.switchToProdEnvironment();
    await seedFilteredRequest();
    const expected = {
      hidden: [],
      wholeBlocks: [],
      filtered: [
        { path: 'requestBody.payload.otp', word: 'otp' },
        { path: 'url.query.token', word: 'token' },
      ],
    };

    const { body: list } = await session.testAgent.get('/v1/activity/requests').expect(200);
    const { body: single } = await session.testAgent.get(`/v1/activity/requests/${list.data[0].id}`).expect(200);

    expect(list.data[0].redaction).to.deep.equal(expected);
    expect(single.data.request.redaction).to.deep.equal(expected);
  });

  it('notes nothing in Development, where Filter never applies', async () => {
    await seedFilteredRequest();

    const { body } = await session.testAgent.get('/v1/activity/requests').expect(200);

    expect(body.data).to.have.length(1);
    expect(body.data[0].redaction).to.equal(undefined);
  });
});
