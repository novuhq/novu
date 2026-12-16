import { type FactoryProvider, Logger } from '@nestjs/common';
import { ConversationActivityRepository, JobRepository, NotificationRepository } from '@novu/dal';
import { SENSITIVE_FIELD_FILTER } from '../../utils/constants';

export { SENSITIVE_FIELD_FILTER };

/**
 * Sets the values of sensitive fields to `[filtered]` in the copies Novu keeps once nothing reads them any more. Every
 * read and write is scoped to the environment and organization given. Safe to call twice.
 */
export interface ISensitiveFieldFilter {
  /**
   * Filters a run with the list saved on its notification (`sensitiveFields`): the notification's `payload` and
   * `overrides`, and its jobs' `payload`, `overrides`, `stepOutput` and digest data. Does nothing for a run without a
   * list or one with a job that can still run.
   */
  filterRun(run: { notificationId: string; environmentId: string; organizationId: string }): Promise<void>;

  /** Filters a resolved conversation's activities, its tool data and signal payloads, with the list given. */
  filterConversation(conversation: {
    conversationId: string;
    environmentId: string;
    organizationId: string;
    sensitiveFields: string[];
  }): Promise<void>;
}

/** The filter outside Enterprise: nothing is filtered. */
export class NoopSensitiveFieldFilter implements ISensitiveFieldFilter {
  async filterRun(): Promise<void> {}

  async filterConversation(): Promise<void> {}
}

/** What `createSensitiveFieldFilter` reads from `@novu/ee-shared-services`. */
export type EnterpriseSensitiveFieldFilterPackage = {
  /** Built with the notification, job and conversation activity repositories, in that order. */
  SensitiveFieldFilterService?: new (
    notificationRepository: NotificationRepository,
    jobRepository: JobRepository,
    conversationActivityRepository: ConversationActivityRepository
  ) => ISensitiveFieldFilter;
};

/**
 * `SENSITIVE_FIELD_FILTER`: the Enterprise `SensitiveFieldFilterService` from `@novu/ee-shared-services` under
 * `NOVU_ENTERPRISE` or `CI_EE_TEST`, otherwise the no-op.
 */
export const sensitiveFieldFilterProvider: FactoryProvider<ISensitiveFieldFilter> = {
  provide: SENSITIVE_FIELD_FILTER,
  useFactory: (
    notificationRepository: NotificationRepository,
    jobRepository: JobRepository,
    conversationActivityRepository: ConversationActivityRepository
  ): ISensitiveFieldFilter =>
    createSensitiveFieldFilter(
      isEnterprise() ? loadEnterprisePackage() : undefined,
      notificationRepository,
      jobRepository,
      conversationActivityRepository
    ),
  inject: [NotificationRepository, JobRepository, ConversationActivityRepository],
};

/**
 * The Enterprise package's filter, built with the repositories, or the no-op without the package. A package that
 * doesn't export the filter also gets the no-op, and logs an error, since sensitive fields then stay as they are.
 */
export function createSensitiveFieldFilter(
  enterprisePackage: EnterpriseSensitiveFieldFilterPackage | undefined,
  notificationRepository: NotificationRepository,
  jobRepository: JobRepository,
  conversationActivityRepository: ConversationActivityRepository
): ISensitiveFieldFilter {
  if (!enterprisePackage) {
    return new NoopSensitiveFieldFilter();
  }

  const { SensitiveFieldFilterService } = enterprisePackage;
  if (!SensitiveFieldFilterService) {
    Logger.error(
      '@novu/ee-shared-services does not export SensitiveFieldFilterService, so sensitive fields are not filtered',
      'EnterpriseProvider'
    );

    return new NoopSensitiveFieldFilter();
  }

  return new SensitiveFieldFilterService(notificationRepository, jobRepository, conversationActivityRepository);
}

function isEnterprise(): boolean {
  return process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true';
}

function loadEnterprisePackage(): EnterpriseSensitiveFieldFilterPackage {
  // biome-ignore lint/style/noCommonJs: a dynamic require keeps @novu/ee-shared-services optional for Community builds
  return require('@novu/ee-shared-services');
}
