import type { EnvironmentRepository } from '@novu/dal';
import { ApiServiceLevelEnum, EnvironmentTypeEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryLRUCacheService, InMemoryLRUCacheStore } from '../in-memory-lru-cache';
import { SensitiveFieldsReader } from './sensitive-fields-reader';

type Harness = {
  environmentType?: EnvironmentTypeEnum;
  isDataPrivacyEnabled?: boolean;
  dataPrivacySettings?: object;
  organizationReadError?: Error;
};

const SCOPE = { organizationId: 'org', environmentId: 'env' };

function createDependencies({
  environmentType = EnvironmentTypeEnum.PROD,
  isDataPrivacyEnabled = true,
  dataPrivacySettings = { filter: { enabled: true }, sensitiveFields: ['otp', 'loginLink'] },
  organizationReadError,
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

  const organizationRepository = {
    findById: async () => {
      reads.push('organization');
      if (organizationReadError) {
        throw organizationReadError;
      }

      return { _id: 'org', apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE, dataPrivacySettings } as never;
    },
  };
  const environmentRepository = {
    findByIdAndOrganization: async () => {
      reads.push('environment');

      return { _id: 'env', type: environmentType } as never;
    },
  } as unknown as EnvironmentRepository;

  return {
    flagReads,
    reads,
    reader: new SensitiveFieldsReader(
      featureFlagsService as never,
      organizationRepository as never,
      environmentRepository,
      new InMemoryLRUCacheService(featureFlagsService as never)
    ),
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

describe('SensitiveFieldsReader.getWords', () => {
  it('returns the organization’s sensitive fields in Production while Filter is on', async () => {
    const { reader } = createDependencies({});

    expect(await reader.getWords(SCOPE)).toEqual(['otp', 'loginLink']);
  });

  it('returns nothing while Filter is off', async () => {
    const { reader } = createDependencies({
      dataPrivacySettings: { filter: { enabled: false }, sensitiveFields: ['otp'] },
    });

    expect(await reader.getWords(SCOPE)).toBeUndefined();
  });

  it('returns nothing when the list is empty', async () => {
    const { reader } = createDependencies({
      dataPrivacySettings: { filter: { enabled: true }, sensitiveFields: [] },
    });

    expect(await reader.getWords(SCOPE)).toBeUndefined();
  });

  it('returns nothing outside Production', async () => {
    const { reader } = createDependencies({ environmentType: EnvironmentTypeEnum.DEV });

    expect(await reader.getWords(SCOPE)).toBeUndefined();
  });

  it('reads nothing but the flag when Data privacy is turned off for the organization', async () => {
    const { reader, flagReads, reads } = createDependencies({ isDataPrivacyEnabled: false });

    expect(await reader.getWords(SCOPE)).toBeUndefined();
    expect(flagReads).toEqual([FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]);
    expect(reads).toEqual([]);
  });

  it('reads nothing in the Community edition', async () => {
    delete process.env.NOVU_ENTERPRISE;
    const { reader, flagReads, reads } = createDependencies({});

    expect(await reader.getWords(SCOPE)).toBeUndefined();
    expect(flagReads).toEqual([]);
    expect(reads).toEqual([]);
  });
});

describe('SensitiveFieldsReader.getMatcher', () => {
  it("matches field names against the organization's words", async () => {
    const { reader, reads } = createDependencies({});

    const matcher = await reader.getMatcher(SCOPE);

    expect(matcher?.match('userOtp')).toBe('otp');
    expect(matcher?.match('name')).toBeUndefined();
    expect(reads).toEqual(expect.arrayContaining(['environment', 'organization']));
  });

  it('gives nothing when there are no words', async () => {
    const { reader } = createDependencies({
      dataPrivacySettings: { filter: { enabled: false }, sensitiveFields: ['otp'] },
    });

    expect(await reader.getMatcher(SCOPE)).toBeUndefined();
  });

  it('rejects when the organization cannot be read, so no caller takes it for no words', async () => {
    const { reader } = createDependencies({ organizationReadError: new Error('organization read failed') });

    await expect(reader.getMatcher(SCOPE)).rejects.toThrow('organization read failed');
  });
});
