import { InMemoryLRUCacheService, InMemoryLRUCacheStore } from '@novu/application-generic';
import { ApiServiceLevelEnum, EnvironmentTypeEnum, FeatureFlagsKeysEnum, UserSessionData } from '@novu/shared';
import { expect } from 'chai';
import { RequestLogSensitiveFields } from './request-log-sensitive-fields.service';

const SESSION = { _id: 'user', organizationId: 'org', environmentId: 'env' } as UserSessionData;

function createService({ filterEnabled = true, sensitiveFields = ['otp', 'loginLink'] } = {}) {
  const reads: string[] = [];
  const featureFlagsService = {
    getFlag: async ({ key }: { key: FeatureFlagsKeysEnum }) =>
      (key !== FeatureFlagsKeysEnum.IS_LRU_CACHE_ENABLED) as never,
  };
  const organizationRepository = {
    findById: async (organizationId: string) => {
      reads.push(`organization ${organizationId}`);

      return {
        _id: organizationId,
        apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE,
        dataPrivacySettings: { filter: { enabled: filterEnabled }, sensitiveFields },
      };
    },
  };
  const environmentRepository = {
    findByIdAndOrganization: async (environmentId: string) => {
      reads.push(`environment ${environmentId}`);

      return { _id: environmentId, type: EnvironmentTypeEnum.PROD };
    },
  };
  const service = new RequestLogSensitiveFields(
    featureFlagsService as never,
    organizationRepository as never,
    environmentRepository as never,
    new InMemoryLRUCacheService(featureFlagsService as never)
  );

  return { service, reads };
}

describe('RequestLogSensitiveFields', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.IS_SELF_HOSTED;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    const cache = new InMemoryLRUCacheService({} as never);
    cache.invalidateAll(InMemoryLRUCacheStore.ORGANIZATION);
    cache.invalidateAll(InMemoryLRUCacheStore.ENVIRONMENT);
  });

  it("matches the organization's words for a session in Production while Filter is on", async () => {
    const { service, reads } = createService();

    const matcher = await service.forSession(SESSION);

    expect(matcher?.match('userOtp')).to.equal('otp');
    expect(matcher?.match('name')).to.equal(undefined);
    expect(reads).to.have.members(['environment env', 'organization org']);
  });

  it('gives nothing and reads nothing without a session', async () => {
    const { service, reads } = createService();

    expect(await service.forSession(undefined)).to.equal(undefined);
    expect(await service.forSession(null)).to.equal(undefined);
    expect(reads).to.deep.equal([]);
  });

  it('gives nothing while Filter is off', async () => {
    const { service } = createService({ filterEnabled: false });

    expect(await service.forSession(SESSION)).to.equal(undefined);
  });

  it('matches for an environment without a session, as a request log read does', async () => {
    const { service } = createService();

    const matcher = await service.forEnvironment({ organizationId: 'org', environmentId: 'env' });

    expect(matcher?.match('loginLink')).to.equal('loginLink');
  });
});
