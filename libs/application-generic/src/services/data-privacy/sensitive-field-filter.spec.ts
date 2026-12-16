import Module from 'node:module';
import { Logger } from '@nestjs/common';
import { ConversationActivityRepository, JobRepository, NotificationRepository } from '@novu/dal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ISensitiveFieldFilter,
  NoopSensitiveFieldFilter,
  SENSITIVE_FIELD_FILTER,
  sensitiveFieldFilterProvider,
} from './sensitive-field-filter';

const ENTERPRISE_PACKAGE = '@novu/ee-shared-services';
const repositories = [{ name: 'notifications' }, { name: 'jobs' }, { name: 'conversationActivities' }];

class FakeEnterpriseFilter implements ISensitiveFieldFilter {
  readonly repositories: unknown[];

  constructor(...repositories: unknown[]) {
    this.repositories = repositories;
  }

  async filterRun(): Promise<void> {}

  async filterConversation(): Promise<void> {}
}

const originalEnv = { ...process.env };

/**
 * Stands in for the Enterprise package, which a Community checkout doesn't build and whose real build may not export
 * the filter yet.
 */
function stubEnterprisePackage(exports: Record<string, unknown>): void {
  const originalRequire = Module.prototype.require;
  vi.spyOn(Module.prototype, 'require').mockImplementation(function (this: Module, id: string) {
    return id === ENTERPRISE_PACKAGE ? exports : originalRequire.call(this, id);
  });
}

async function buildFilter(): Promise<ISensitiveFieldFilter> {
  return sensitiveFieldFilterProvider.useFactory(...repositories);
}

beforeEach(() => {
  delete process.env.NOVU_ENTERPRISE;
  delete process.env.CI_EE_TEST;
});

afterEach(() => {
  process.env = { ...originalEnv };
  vi.restoreAllMocks();
});

describe('sensitiveFieldFilterProvider', () => {
  it('provides SENSITIVE_FIELD_FILTER from the notification, job and conversation activity repositories, in that order', () => {
    expect(sensitiveFieldFilterProvider.provide).toBe(SENSITIVE_FIELD_FILTER);
    expect(sensitiveFieldFilterProvider.inject).toEqual([
      NotificationRepository,
      JobRepository,
      ConversationActivityRepository,
    ]);
  });

  it('is the no-op outside Enterprise, and logs nothing', async () => {
    process.env.NOVU_ENTERPRISE = 'false';
    const logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);
    const filter = await buildFilter();

    expect(filter).toBeInstanceOf(NoopSensitiveFieldFilter);
    expect(logError).not.toHaveBeenCalled();
    await expect(
      filter.filterRun({ notificationId: 'notification', environmentId: 'env', organizationId: 'org' })
    ).resolves.toBeUndefined();
    await expect(
      filter.filterConversation({
        conversationId: 'conversation',
        environmentId: 'env',
        organizationId: 'org',
        sensitiveFields: ['otp'],
      })
    ).resolves.toBeUndefined();
  });

  it.each(['NOVU_ENTERPRISE', 'CI_EE_TEST'])(
    'builds the Enterprise filter with the repositories in inject order under %s',
    async (variable) => {
      process.env[variable] = 'true';
      stubEnterprisePackage({ SensitiveFieldFilterService: FakeEnterpriseFilter });
      const filter = await buildFilter();

      expect(filter).toBeInstanceOf(FakeEnterpriseFilter);
      expect(filter).toMatchObject({ repositories });
    }
  );

  it('is the no-op in Enterprise when the package does not export the filter, and logs an error', async () => {
    process.env.NOVU_ENTERPRISE = 'true';
    stubEnterprisePackage({});
    const logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);

    expect(await buildFilter()).toBeInstanceOf(NoopSensitiveFieldFilter);
    expect(logError).toHaveBeenCalledOnce();
  });
});
