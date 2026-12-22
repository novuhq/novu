import type { EnvironmentRepository } from '@novu/dal';
import { ApiServiceLevelEnum, EnvironmentTypeEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryLRUCacheService, InMemoryLRUCacheStore } from '../in-memory-lru-cache';
import { getDataPrivacyState } from './data-privacy-state';

type Harness = {
  environmentType?: EnvironmentTypeEnum | null;
  flags?: Partial<Record<FeatureFlagsKeysEnum, boolean>>;
  dataPrivacySettings?: object;
};

const CONTEXT = { organizationId: 'org', environmentId: 'env', userId: 'user' };
const ALL_ON = {
  [FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]: true,
  [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: true,
};

function createDependencies({
  environmentType = EnvironmentTypeEnum.PROD,
  flags = ALL_ON,
  dataPrivacySettings,
}: Harness) {
  const flagReads: FeatureFlagsKeysEnum[] = [];
  const organizationReads: unknown[][] = [];
  const environmentReads: unknown[][] = [];
  const featureFlagsService = {
    getFlag: async ({ key }: { key: FeatureFlagsKeysEnum }) => {
      if (key !== FeatureFlagsKeysEnum.IS_LRU_CACHE_ENABLED) {
        flagReads.push(key);
      }

      return (flags[key] ?? false) as never;
    },
  };

  return {
    flagReads,
    organizationReads,
    environmentReads,
    dependencies: {
      featureFlagsService,
      inMemoryLRUCacheService: new InMemoryLRUCacheService(featureFlagsService as never),
      organizationRepository: {
        findById: async (...args: unknown[]) => {
          organizationReads.push(args);

          return { _id: 'org', apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE, dataPrivacySettings } as never;
        },
      },
      environmentRepository: {
        findByIdAndOrganization: async (...args: unknown[]) => {
          environmentReads.push(args);

          return environmentType === null ? null : ({ _id: 'env', type: environmentType } as never);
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

describe('getDataPrivacyState', () => {
  it('applies in Production when the organization can use Data privacy, with its saved settings', async () => {
    const { dependencies } = createDependencies({
      dataPrivacySettings: { hide: { enabled: true, payload: 'sensitive' }, sensitiveFields: ['pin'] },
    });

    const state = await getDataPrivacyState(dependencies, CONTEXT);

    expect(state.applies).toBe(true);
    expect(state.settings?.hide).toEqual({
      enabled: true,
      payload: 'sensitive',
      messageContent: true,
      subscriber: true,
    });
    expect(state.settings?.sensitiveFields).toEqual(['pin']);
  });

  it('reads the environment and the organization for the session, the organization once for both answers', async () => {
    const { dependencies, environmentReads, organizationReads } = createDependencies({});

    await getDataPrivacyState(dependencies, CONTEXT);

    expect(environmentReads).toEqual([['env', 'org']]);
    expect(organizationReads).toEqual([['org']]);
  });

  it('reads the organization once on self-hosted Enterprise, where the access check needs no plan', async () => {
    process.env.IS_SELF_HOSTED = 'true';
    const { dependencies, organizationReads } = createDependencies({
      dataPrivacySettings: { hide: { enabled: true } },
    });

    const state = await getDataPrivacyState(dependencies, CONTEXT);

    expect(state.applies).toBe(true);
    expect(organizationReads).toHaveLength(1);
  });

  it("doesn't apply outside Production, without evaluating flags or reading the organization", async () => {
    const { dependencies, flagReads, organizationReads } = createDependencies({
      environmentType: EnvironmentTypeEnum.DEV,
    });

    expect(await getDataPrivacyState(dependencies, CONTEXT)).toEqual({ applies: false, settings: null });
    expect(flagReads).toEqual([]);
    expect(organizationReads).toEqual([]);
  });

  it("doesn't apply when the environment isn't found", async () => {
    const { dependencies } = createDependencies({ environmentType: null });

    expect(await getDataPrivacyState(dependencies, CONTEXT)).toEqual({ applies: false, settings: null });
  });

  it("doesn't apply when the organization can't use Data privacy", async () => {
    const turnedOff = createDependencies({ flags: { [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: true } });
    const rbacOff = createDependencies({ flags: { [FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]: true } });

    expect(await getDataPrivacyState(turnedOff.dependencies, CONTEXT)).toEqual({ applies: false, settings: null });
    expect(await getDataPrivacyState(rbacOff.dependencies, CONTEXT)).toEqual({ applies: false, settings: null });
  });

  it("doesn't apply in Community", async () => {
    delete process.env.NOVU_ENTERPRISE;
    const { dependencies } = createDependencies({});

    expect(await getDataPrivacyState(dependencies, CONTEXT)).toEqual({ applies: false, settings: null });
  });

  it('serves repeated calls from the in-memory cache while it is on', async () => {
    const { dependencies, environmentReads, organizationReads } = createDependencies({
      flags: { ...ALL_ON, [FeatureFlagsKeysEnum.IS_LRU_CACHE_ENABLED]: true },
    });

    await getDataPrivacyState(dependencies, CONTEXT);
    await getDataPrivacyState(dependencies, CONTEXT);

    expect(environmentReads).toHaveLength(1);
    expect(organizationReads).toHaveLength(1);
  });
});
