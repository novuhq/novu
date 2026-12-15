import { HttpException } from '@nestjs/common';
import { ApiServiceLevelEnum, FeatureFlagsKeysEnum } from '@novu/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { assertDataPrivacyEnabled, checkDataPrivacyAccess, DataPrivacyAccessEnum } from './data-privacy-access';

type Harness = {
  flags?: Partial<Record<FeatureFlagsKeysEnum, boolean>>;
  apiServiceLevel?: ApiServiceLevelEnum;
};

function createDependencies({ flags = {}, apiServiceLevel }: Harness) {
  const flagReads: FeatureFlagsKeysEnum[] = [];
  const organizationReads: string[] = [];

  return {
    flagReads,
    organizationReads,
    dependencies: {
      featureFlagsService: {
        getFlag: async ({ key }: { key: FeatureFlagsKeysEnum }) => {
          flagReads.push(key);

          return (flags[key] ?? false) as never;
        },
      },
      organizationRepository: {
        findById: async (id: string) => {
          organizationReads.push(id);

          return { _id: id, apiServiceLevel } as never;
        },
      },
    },
  };
}

const CONTEXT = { organizationId: 'org', userId: 'user' };
const ALL_ON = {
  [FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]: true,
  [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: true,
};

describe('checkDataPrivacyAccess', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.IS_SELF_HOSTED;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('is enabled for an Enterprise organization with the flag and RBAC on', async () => {
    const { dependencies } = createDependencies({ flags: ALL_ON, apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE });

    expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.ENABLED);
  });

  it('is unavailable in Community without reading anything', async () => {
    delete process.env.NOVU_ENTERPRISE;
    const { dependencies, flagReads, organizationReads } = createDependencies({ flags: ALL_ON });

    expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.COMMUNITY);
    expect(flagReads).toEqual([]);
    expect(organizationReads).toEqual([]);
  });

  it('is turned off without the rollout flag', async () => {
    const { dependencies, organizationReads } = createDependencies({
      flags: { [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: true },
      apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE,
    });

    expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.TURNED_OFF);
    expect(organizationReads).toEqual([]);
  });

  it('is not in the plan below Enterprise on Cloud, Business included', async () => {
    for (const apiServiceLevel of [ApiServiceLevelEnum.FREE, ApiServiceLevelEnum.PRO, ApiServiceLevelEnum.BUSINESS]) {
      const { dependencies } = createDependencies({ flags: ALL_ON, apiServiceLevel });

      expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.NOT_IN_PLAN);
    }
  });

  it('treats an organization without a plan as Free', async () => {
    const { dependencies } = createDependencies({ flags: ALL_ON });

    expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.NOT_IN_PLAN);
  });

  it('needs RBAC on Cloud', async () => {
    const { dependencies } = createDependencies({
      flags: { [FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]: true },
      apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE,
    });

    expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.RBAC_OFF);
  });

  describe('self-hosted Enterprise', () => {
    beforeEach(() => {
      process.env.IS_SELF_HOSTED = 'true';
    });

    it('has no plan to check, and takes RBAC from the flag alone', async () => {
      const { dependencies, organizationReads } = createDependencies({ flags: ALL_ON });

      expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.ENABLED);
      expect(organizationReads).toEqual([]);
    });

    it('needs the RBAC flag', async () => {
      const { dependencies } = createDependencies({ flags: { [FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]: true } });

      expect(await checkDataPrivacyAccess(dependencies, CONTEXT)).toBe(DataPrivacyAccessEnum.RBAC_OFF);
    });
  });
});

describe('assertDataPrivacyEnabled', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.IS_SELF_HOSTED;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  /** The status and message the assert throws with. */
  async function getRefusal(assertion: Promise<void>) {
    const error = await assertion.then(
      () => undefined,
      (refusal: unknown) => refusal
    );
    expect(error).toBeInstanceOf(HttpException);

    return { status: (error as HttpException).getStatus(), message: (error as HttpException).message };
  }

  it('lets an Enterprise organization with the flag and RBAC on through', async () => {
    const { dependencies } = createDependencies({ flags: ALL_ON, apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE });

    await expect(assertDataPrivacyEnabled(dependencies, CONTEXT)).resolves.toBeUndefined();
  });

  it('refuses Community', async () => {
    delete process.env.NOVU_ENTERPRISE;
    const { dependencies } = createDependencies({ flags: ALL_ON, apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE });

    expect(await getRefusal(assertDataPrivacyEnabled(dependencies, CONTEXT))).toEqual({
      status: 403,
      message: 'Data privacy is not enabled for this organization.',
    });
  });

  it('refuses without the rollout flag', async () => {
    const { dependencies } = createDependencies({
      flags: { [FeatureFlagsKeysEnum.IS_RBAC_ENABLED]: true },
      apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE,
    });

    expect(await getRefusal(assertDataPrivacyEnabled(dependencies, CONTEXT))).toEqual({
      status: 403,
      message: 'Data privacy is not enabled for this organization.',
    });
  });

  it('asks for the Enterprise plan on Cloud', async () => {
    const { dependencies } = createDependencies({ flags: ALL_ON, apiServiceLevel: ApiServiceLevelEnum.BUSINESS });

    expect(await getRefusal(assertDataPrivacyEnabled(dependencies, CONTEXT))).toEqual({
      status: 402,
      message: 'Data privacy is part of the Enterprise plan.',
    });
  });

  it('refuses while RBAC is off, on Cloud and self-hosted', async () => {
    const flags = { [FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED]: true };
    const cloud = createDependencies({ flags, apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE });
    const rbacRefusal = { status: 403, message: 'Data privacy needs role-based access control.' };

    expect(await getRefusal(assertDataPrivacyEnabled(cloud.dependencies, CONTEXT))).toEqual(rbacRefusal);

    process.env.IS_SELF_HOSTED = 'true';
    const selfHosted = createDependencies({ flags });

    expect(await getRefusal(assertDataPrivacyEnabled(selfHosted.dependencies, CONTEXT))).toEqual(rbacRefusal);
  });
});
