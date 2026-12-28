import type { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  ApiServiceLevelEnum,
  EnvironmentTypeEnum,
  MemberRoleEnum,
  type UserSessionData,
} from '@novu/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureFlagsService } from './feature-flags';
import { ProductionRoleService } from './production-role.service';

const DEVELOPMENT_ID = '6615943e7ace93b0540ae377';
const PRODUCTION_ID = '6615943e7ace93b0540ae378';
const ORGANIZATION_ID = '6615943e7ace93b0540ae379';
const ENVIRONMENTS = [
  { _id: DEVELOPMENT_ID, type: EnvironmentTypeEnum.DEV },
  { _id: PRODUCTION_ID, type: EnvironmentTypeEnum.PROD },
];

/** `bridge-url-role.guard.spec.ts` covers who is restricted; this covers the environment the question is about. */
describe('ProductionRoleService', () => {
  const find = vi.fn();
  const findOne = vi.fn();
  const getFlag = vi.fn();
  const service = new ProductionRoleService(
    { find, findOne } as unknown as EnvironmentRepository,
    {
      findById: async () => ({ apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE }),
    } as unknown as CommunityOrganizationRepository,
    { getFlag } as unknown as FeatureFlagsService
  );

  const memberIn = (environmentId: string, role = MemberRoleEnum.AUTHOR) =>
    ({
      _id: 'user',
      scheme: ApiAuthSchemeEnum.BEARER,
      roles: [role],
      environmentId,
      organizationId: ORGANIZATION_ID,
    }) as UserSessionData;

  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('NOVU_ENTERPRISE', 'true');
    vi.stubEnv('IS_SELF_HOSTED', 'false');
    getFlag.mockResolvedValue(true);
    find.mockResolvedValue(ENVIRONMENTS);
    findOne.mockImplementation(async ({ _id }) => ENVIRONMENTS.find((environment) => environment._id === _id) ?? null);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('goes by the environment it is asked about, not the one the caller works in', async () => {
    await expect(service.isRestricted(memberIn(DEVELOPMENT_ID), PRODUCTION_ID)).resolves.toBe(true);
    await expect(service.isRestricted(memberIn(PRODUCTION_ID), DEVELOPMENT_ID)).resolves.toBe(false);
  });

  it('asks about the environment the caller works in by default', async () => {
    await expect(service.isRestricted(memberIn(PRODUCTION_ID))).resolves.toBe(true);
    await expect(service.isRestricted(memberIn(DEVELOPMENT_ID))).resolves.toBe(false);
  });

  it('answers for every environment of the organization with one read', async () => {
    const isRestrictedIn = await service.getRestrictedEnvironments(memberIn(DEVELOPMENT_ID));

    expect([DEVELOPMENT_ID, PRODUCTION_ID, 'unknown'].map(isRestrictedIn)).toEqual([false, true, true]);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith({ _organizationId: ORGANIZATION_ID }, 'type name');
  });

  it('restricts an Owner nowhere, reading nothing', async () => {
    const isRestrictedIn = await service.getRestrictedEnvironments(memberIn(PRODUCTION_ID, MemberRoleEnum.OWNER));

    expect(isRestrictedIn(PRODUCTION_ID)).toBe(false);
    expect(find).not.toHaveBeenCalled();
    expect(getFlag).not.toHaveBeenCalled();
  });

  it('restricts nobody while roles are off', async () => {
    getFlag.mockResolvedValue(false);
    const isRestrictedIn = await service.getRestrictedEnvironments(memberIn(PRODUCTION_ID));

    expect(isRestrictedIn(PRODUCTION_ID)).toBe(false);
  });
});
