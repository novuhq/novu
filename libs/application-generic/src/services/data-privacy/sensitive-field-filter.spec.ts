import { ConversationActivityRepository, JobRepository, NotificationRepository } from '@novu/dal';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSensitiveFieldFilter,
  type EnterpriseSensitiveFieldFilterPackage,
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

  async filterRuns(): Promise<void> {}

  async filterConversation(): Promise<void> {}
}

beforeEach(() => {
  vi.stubEnv('NOVU_ENTERPRISE', 'false');
  vi.stubEnv('CI_EE_TEST', 'false');
});

afterEach(() => {
  vi.unstubAllEnvs();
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

  it('is the no-op outside Enterprise', async () => {
    const filter = await sensitiveFieldFilterProvider.useFactory(
      notificationRepository,
      jobRepository,
      conversationActivityRepository
    );

    expect(filter).toBeInstanceOf(NoopSensitiveFieldFilter);
    await expect(
      filter.filterRun({ notificationId: 'notification', environmentId: 'env', organizationId: 'org' })
    ).resolves.toBeUndefined();
    await expect(
      filter.filterRuns({ notificationIds: ['notification'], environmentId: 'env', organizationId: 'org' })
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
  const create = (loadEnterprisePackage: () => EnterpriseSensitiveFieldFilterPackage) =>
    createSensitiveFieldFilter(
      loadEnterprisePackage,
      notificationRepository,
      jobRepository,
      conversationActivityRepository
    );

  for (const flag of ['NOVU_ENTERPRISE', 'CI_EE_TEST']) {
    it(`builds the Enterprise filter with the repositories in inject order under ${flag}`, () => {
      vi.stubEnv(flag, 'true');

      const filter = create(() => ({ SensitiveFieldFilterService: FakeEnterpriseFilter }));

      expect(filter).toBeInstanceOf(FakeEnterpriseFilter);
      expect(filter).toMatchObject({
        repositories: [notificationRepository, jobRepository, conversationActivityRepository],
      });
    });
  }

  it('is the no-op in Community, without loading the Enterprise package', () => {
    const loadEnterprisePackage = vi.fn(() => ({ SensitiveFieldFilterService: FakeEnterpriseFilter }));

    expect(create(loadEnterprisePackage)).toBeInstanceOf(NoopSensitiveFieldFilter);
    expect(loadEnterprisePackage).not.toHaveBeenCalled();
  });

  it('throws under Enterprise when the Enterprise package does not export the filter', () => {
    vi.stubEnv('NOVU_ENTERPRISE', 'true');

    expect(() => create(() => ({}))).toThrow('@novu/ee-shared-services does not export SensitiveFieldFilterService');
  });
});
