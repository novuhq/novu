import type { EnvironmentRepository } from '@novu/dal';
import { ApiServiceLevelEnum, EnvironmentTypeEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryLRUCacheService, InMemoryLRUCacheStore } from '../in-memory-lru-cache';
import { getFilterSensitiveFields } from './filter-sensitive-fields';

type Harness = {
  environmentType?: EnvironmentTypeEnum;
  isDataPrivacyEnabled?: boolean;
  dataPrivacySettings?: object;
};

const CONTEXT = { organizationId: 'org', environmentId: 'env', userId: 'user' };

function createDependencies({
  environmentType = EnvironmentTypeEnum.PROD,
  isDataPrivacyEnabled = true,
  dataPrivacySettings = { filter: { enabled: true }, sensitiveFields: ['otp', 'loginLink'] },
}: Harness) {
  const flagReads: FeatureFlagsKeysEnum[] = [];
  const reads: string[] = [];
  const featureFlagsService = {
    getFlag: async ({ key }: { key: FeatureFlagsKeysEnum }) => {
      if (key === FeatureFlagsKeysEnum.IS_LRU_CACHE_ENABLED) {
        return false as never;
      }

      flagReads.push(key);

      return (key === FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED ? isDataPrivacyEnabled : true) as never;
    },
  };

  return {
    flagReads,
    reads,
    dependencies: {
      featureFlagsService,
      inMemoryLRUCacheService: new InMemoryLRUCacheService(featureFlagsService as never),
      organizationRepository: {
        findById: async () => {
          reads.push('organization');

          return { _id: 'org', apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE, dataPrivacySettings } as never;
        },
      },
      environmentRepository: {
        findByIdAndOrganization: async () => {
          reads.push('environment');

          return { _id: 'env', type: environmentType } as never;
        },
      } as unknown as EnvironmentRepository,
    },
  };
}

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

describe('getFilterSensitiveFields', () => {
  it('returns the organization’s sensitive fields in Production while Filter is on', async () => {
    const { dependencies } = createDependencies({});

    expect(await getFilterSensitiveFields(dependencies, CONTEXT)).toEqual(['otp', 'loginLink']);
  });

  it('returns nothing while Filter is off', async () => {
    const { dependencies } = createDependencies({
      dataPrivacySettings: { filter: { enabled: false }, sensitiveFields: ['otp'] },
    });

    expect(await getFilterSensitiveFields(dependencies, CONTEXT)).toBeUndefined();
  });

  it('returns nothing when the list is empty', async () => {
    const { dependencies } = createDependencies({
      dataPrivacySettings: { filter: { enabled: true }, sensitiveFields: [] },
    });

    expect(await getFilterSensitiveFields(dependencies, CONTEXT)).toBeUndefined();
  });

  it('returns nothing outside Production', async () => {
    const { dependencies } = createDependencies({ environmentType: EnvironmentTypeEnum.DEV });

    expect(await getFilterSensitiveFields(dependencies, CONTEXT)).toBeUndefined();
  });

  it('reads nothing but the flag when Data privacy is turned off for the organization', async () => {
    const { dependencies, flagReads, reads } = createDependencies({ isDataPrivacyEnabled: false });

    expect(await getFilterSensitiveFields(dependencies, CONTEXT)).toBeUndefined();
    expect(flagReads).toEqual([FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]);
    expect(reads).toEqual([]);
  });

  it('reads nothing in the Community edition', async () => {
    delete process.env.NOVU_ENTERPRISE;
    const { dependencies, flagReads, reads } = createDependencies({});

    expect(await getFilterSensitiveFields(dependencies, CONTEXT)).toBeUndefined();
    expect(flagReads).toEqual([]);
    expect(reads).toEqual([]);
  });
});
