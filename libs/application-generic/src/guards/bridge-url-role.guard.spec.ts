import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import type { CommunityOrganizationRepository, EnvironmentRepository } from '@novu/dal';
import { ApiAuthSchemeEnum, ApiServiceLevelEnum, EnvironmentTypeEnum, MemberRoleEnum } from '@novu/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FeatureFlagsService } from '../services/feature-flags';
import { ProductionRoleService } from '../services/production-role.service';
import { encodeBase62 } from '../utils/base62';
import { BridgeUrlRoleGuard } from './bridge-url-role.guard';

const ENVIRONMENT_ID = '6615943e7ace93b0540ae377';
const ORGANIZATION_ID = '6615943e7ace93b0540ae378';
const BRIDGE_URL = 'https://example.com/api/novu';

type Caller = { scheme?: ApiAuthSchemeEnum; roles?: MemberRoleEnum[]; environmentId?: string };

describe('BridgeUrlRoleGuard', () => {
  const findEnvironment = vi.fn();
  const findOrganization = vi.fn();
  const getFlag = vi.fn();
  const guard = new BridgeUrlRoleGuard(
    new ProductionRoleService(
      { findOne: findEnvironment } as unknown as EnvironmentRepository,
      { findById: findOrganization } as unknown as CommunityOrganizationRepository,
      { getFlag } as unknown as FeatureFlagsService
    )
  );

  /** An Author signed in to the dashboard, unless the test says otherwise. */
  function request(body: unknown, caller: Caller = {}) {
    const user = {
      _id: 'user',
      scheme: ApiAuthSchemeEnum.BEARER,
      roles: [MemberRoleEnum.AUTHOR],
      environmentId: ENVIRONMENT_ID,
      organizationId: ORGANIZATION_ID,
      ...caller,
    };

    return guard.canActivate({
      switchToHttp: () => ({ getRequest: () => ({ body, user }) }),
    } as unknown as ExecutionContext);
  }

  function expectNothingRead() {
    expect(getFlag).not.toHaveBeenCalled();
    expect(findEnvironment).not.toHaveBeenCalled();
    expect(findOrganization).not.toHaveBeenCalled();
  }

  // Novu Cloud, in Production, on a plan with roles.
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv('NOVU_ENTERPRISE', 'true');
    vi.stubEnv('IS_SELF_HOSTED', 'false');
    getFlag.mockResolvedValue(true);
    findEnvironment.mockResolvedValue({ type: EnvironmentTypeEnum.PROD });
    findOrganization.mockResolvedValue({ apiServiceLevel: ApiServiceLevelEnum.ENTERPRISE });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe('in Production', () => {
    it.each([ApiAuthSchemeEnum.BEARER, ApiAuthSchemeEnum.OAUTH2, ApiAuthSchemeEnum.INTERNAL])(
      'refuses an Author signed in with %s',
      async (scheme) => {
        await expect(request({ bridgeUrl: BRIDGE_URL }, { scheme })).rejects.toThrow(
          new ForbiddenException('Only Owners and Admins can set a bridge URL in Production.')
        );
      }
    );

    it.each([[[MemberRoleEnum.VIEWER]], [[]], [undefined]])('refuses a member with roles %j', async (roles) => {
      await expect(request({ bridgeUrl: BRIDGE_URL }, { roles })).rejects.toThrow(ForbiddenException);
    });

    it.each([MemberRoleEnum.OWNER, MemberRoleEnum.ADMIN])('lets %s set one, reading nothing', async (role) => {
      await expect(request({ bridgeUrl: BRIDGE_URL }, { roles: [role] })).resolves.toBe(true);
      expectNothingRead();
    });

    it.each([ApiAuthSchemeEnum.API_KEY, ApiAuthSchemeEnum.KEYLESS])(
      'lets %s set one, reading nothing',
      async (scheme) => {
        await expect(request({ bridgeUrl: BRIDGE_URL }, { scheme, roles: [] })).resolves.toBe(true);
        expectNothingRead();
      }
    );
  });

  describe('what sets a bridge URL', () => {
    it.each([
      ['clearing a saved one', { bridgeUrl: null }],
      ['one next to other fields', { active: true, bridgeUrl: BRIDGE_URL }],
      ['one event of a bulk trigger', { events: [{ name: 'a' }, { name: 'b', bridgeUrl: BRIDGE_URL }] }],
    ])('refuses %s', async (_, body) => {
      await expect(request(body)).rejects.toThrow(ForbiddenException);
    });

    it.each([
      ['no body', undefined],
      ['other fields', { active: true }],
      ['an empty string', { bridgeUrl: '' }],
      ['a bulk trigger without one', { events: [{ name: 'a' }, { name: 'b', bridgeUrl: '' }] }],
      ['events that are not a list, left to validation', { events: 'a' }],
      ['an empty event, left to validation', { events: [null] }],
    ])('lets %s through, reading nothing', async (_, body) => {
      await expect(request(body)).resolves.toBe(true);
      expectNothingRead();
    });
  });

  describe('environment', () => {
    it('lets an Author set one in Development', async () => {
      findEnvironment.mockResolvedValue({ type: EnvironmentTypeEnum.DEV });

      await expect(request({ bridgeUrl: BRIDGE_URL })).resolves.toBe(true);
      expect(findEnvironment).toHaveBeenCalledWith(
        { _id: ENVIRONMENT_ID, _organizationId: ORGANIZATION_ID },
        'type name'
      );
    });

    it('resolves an environment slug', async () => {
      findEnvironment.mockResolvedValue({ type: EnvironmentTypeEnum.DEV });
      const environmentId = `development_env_${encodeBase62(ENVIRONMENT_ID)}`;

      await expect(request({ bridgeUrl: BRIDGE_URL }, { environmentId })).resolves.toBe(true);
      expect(findEnvironment.mock.calls[0][0]._id).toBe(ENVIRONMENT_ID);
    });

    it('refuses an environment that is unknown or outside the organization', async () => {
      findEnvironment.mockResolvedValue(null);

      await expect(request({ bridgeUrl: BRIDGE_URL })).rejects.toThrow(ForbiddenException);
    });
  });

  describe('where roles are off', () => {
    it('lets every member set one in Community, reading nothing', async () => {
      vi.stubEnv('NOVU_ENTERPRISE', 'false');

      await expect(request({ bridgeUrl: BRIDGE_URL })).resolves.toBe(true);
      expectNothingRead();
    });

    it('lets every member set one while the flag is off', async () => {
      getFlag.mockResolvedValue(false);

      await expect(request({ bridgeUrl: BRIDGE_URL })).resolves.toBe(true);
    });

    it.each([ApiServiceLevelEnum.FREE, undefined])('lets every member set one on plan %s', async (apiServiceLevel) => {
      findOrganization.mockResolvedValue({ apiServiceLevel });

      await expect(request({ bridgeUrl: BRIDGE_URL })).resolves.toBe(true);
    });

    it('goes by the flag alone on self-hosted Enterprise, which has no plans', async () => {
      vi.stubEnv('IS_SELF_HOSTED', 'true');
      findOrganization.mockResolvedValue({ apiServiceLevel: ApiServiceLevelEnum.FREE });

      await expect(request({ bridgeUrl: BRIDGE_URL })).rejects.toThrow(ForbiddenException);
      expect(findOrganization).not.toHaveBeenCalled();
    });
  });
});
