import { Logger } from '@nestjs/common';
import { ConversationActivityRepository, JobRepository, NotificationRepository } from '@novu/dal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSensitiveFieldFilter,
  type ISensitiveFieldFilter,
  NoopSensitiveFieldFilter,
  SENSITIVE_FIELD_FILTER,
  sensitiveFieldFilterProvider,
} from './sensitive-field-filter';

const notificationRepository = { name: 'notifications' } as never;
const jobRepository = { name: 'jobs' } as never;
const conversationActivityRepository = { name: 'conversationActivities' } as never;

class FakeEnterpriseFilter implements ISensitiveFieldFilter {
  readonly repositories: unknown[];

  constructor(...repositories: unknown[]) {
    this.repositories = repositories;
  }

  async filterRun(): Promise<void> {}

  async filterConversation(): Promise<void> {}
}

const originalEnv = { ...process.env };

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
    const filter = await sensitiveFieldFilterProvider.useFactory(
      notificationRepository,
      jobRepository,
      conversationActivityRepository
    );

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
});

describe('createSensitiveFieldFilter', () => {
  it('builds the Enterprise filter with the repositories in inject order', () => {
    const filter = createSensitiveFieldFilter(
      { SensitiveFieldFilterService: FakeEnterpriseFilter },
      notificationRepository,
      jobRepository,
      conversationActivityRepository
    );

    expect(filter).toBeInstanceOf(FakeEnterpriseFilter);
    expect(filter).toMatchObject({
      repositories: [notificationRepository, jobRepository, conversationActivityRepository],
    });
  });

  it('is the no-op without the Enterprise package', () => {
    expect(
      createSensitiveFieldFilter(undefined, notificationRepository, jobRepository, conversationActivityRepository)
    ).toBeInstanceOf(NoopSensitiveFieldFilter);
  });

  it('is the no-op when the Enterprise package does not export the filter, and logs an error', () => {
    const logError = vi.spyOn(Logger, 'error').mockImplementation(() => undefined);

    expect(
      createSensitiveFieldFilter({}, notificationRepository, jobRepository, conversationActivityRepository)
    ).toBeInstanceOf(NoopSensitiveFieldFilter);
    expect(logError).toHaveBeenCalledOnce();
  });
});
