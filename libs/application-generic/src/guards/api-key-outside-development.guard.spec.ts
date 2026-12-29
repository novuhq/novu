import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { EnvironmentRepository } from '@novu/dal';
import { ApiAuthSchemeEnum, EnvironmentTypeEnum } from '@novu/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeBase62 } from '../utils/base62';
import { ApiKeyOutsideDevelopmentGuard, RequireApiKeyOutsideDevelopment } from './api-key-outside-development.guard';

const ENVIRONMENT_ID = '6615943e7ace93b0540ae377';
const ORGANIZATION_ID = '6615943e7ace93b0540ae378';

class TestController {
  @RequireApiKeyOutsideDevelopment()
  write() {}

  @RequireApiKeyOutsideDevelopment({ exceptFields: ['active'] })
  patch() {}
}

describe('ApiKeyOutsideDevelopmentGuard', () => {
  const findOne = vi.fn();
  const guard = new ApiKeyOutsideDevelopmentGuard(new Reflector(), { findOne } as unknown as EnvironmentRepository);

  function contextFor(
    scheme: ApiAuthSchemeEnum,
    {
      body,
      handler = 'write',
      environmentId = ENVIRONMENT_ID,
    }: { body?: unknown; handler?: 'write' | 'patch'; environmentId?: string } = {}
  ) {
    const request = { body, user: { scheme, environmentId, organizationId: ORGANIZATION_ID } };

    return {
      switchToHttp: () => ({ getRequest: () => request }),
      getHandler: () => TestController.prototype[handler],
    } as unknown as ExecutionContext;
  }

  beforeEach(() => {
    findOne.mockReset();
    findOne.mockResolvedValue({ type: EnvironmentTypeEnum.PROD });
  });

  it.each([ApiAuthSchemeEnum.API_KEY, ApiAuthSchemeEnum.KEYLESS])(
    'lets %s write to any environment',
    async (scheme) => {
      await expect(guard.canActivate(contextFor(scheme))).resolves.toBe(true);
      expect(findOne).not.toHaveBeenCalled();
    }
  );

  describe.each([ApiAuthSchemeEnum.BEARER, ApiAuthSchemeEnum.OAUTH2, ApiAuthSchemeEnum.INTERNAL])('%s', (scheme) => {
    it('writes to a development environment', async () => {
      findOne.mockResolvedValue({ type: EnvironmentTypeEnum.DEV });

      await expect(guard.canActivate(contextFor(scheme))).resolves.toBe(true);
      expect(findOne).toHaveBeenCalledWith({ _id: ENVIRONMENT_ID, _organizationId: ORGANIZATION_ID }, 'type name');
    });

    it('is refused in any other environment', async () => {
      await expect(guard.canActivate(contextFor(scheme))).rejects.toThrow(ForbiddenException);
    });
  });

  it('resolves an environment slug', async () => {
    findOne.mockResolvedValue({ type: EnvironmentTypeEnum.DEV });
    const environmentId = `development_env_${encodeBase62(ENVIRONMENT_ID)}`;

    await expect(guard.canActivate(contextFor(ApiAuthSchemeEnum.BEARER, { environmentId }))).resolves.toBe(true);
    expect(findOne.mock.calls[0][0]._id).toBe(ENVIRONMENT_ID);
  });

  it('refuses an environment that is unknown or outside the organization', async () => {
    findOne.mockResolvedValue(null);
    await expect(guard.canActivate(contextFor(ApiAuthSchemeEnum.BEARER))).rejects.toThrow(ForbiddenException);
  });

  it('refuses an invalid environment id without querying', async () => {
    const context = contextFor(ApiAuthSchemeEnum.BEARER, { environmentId: 'nope' });

    await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
    expect(findOne).not.toHaveBeenCalled();
  });

  describe('except fields', () => {
    const patch = (body: unknown) =>
      guard.canActivate(contextFor(ApiAuthSchemeEnum.BEARER, { handler: 'patch', body }));

    it('allows a change to only those fields', async () => {
      await expect(patch({ active: false })).resolves.toBe(true);
    });

    it.each([{ active: false, name: 'Renamed' }, { name: 'Renamed' }, {}, undefined])('refuses %j', async (body) => {
      await expect(patch(body)).rejects.toThrow(ForbiddenException);
    });

    it('does not apply to a route that names none', async () => {
      const context = contextFor(ApiAuthSchemeEnum.BEARER, { body: { active: false } });

      await expect(guard.canActivate(context)).rejects.toThrow(ForbiddenException);
    });
  });
});
