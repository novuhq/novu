import type { FactoryProvider } from '@nestjs/common';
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
      loadEnterprisePackage,
      notificationRepository,
      jobRepository,
      conversationActivityRepository
    ),
  inject: [NotificationRepository, JobRepository, ConversationActivityRepository],
};

/**
 * Under `NOVU_ENTERPRISE` or `CI_EE_TEST`, the Enterprise package's filter built with the repositories; otherwise the
 * no-op, and the package is never loaded. Under Enterprise a package without the filter throws: the monorepo and
 * `.source` are out of step, and a no-op would keep the real values of runs that show them as filtered.
 */
export function createSensitiveFieldFilter(
  loadEnterprisePackage: () => EnterpriseSensitiveFieldFilterPackage,
  notificationRepository: NotificationRepository,
  jobRepository: JobRepository,
  conversationActivityRepository: ConversationActivityRepository
): ISensitiveFieldFilter {
  if (!isEnterprise()) {
    return new NoopSensitiveFieldFilter();
  }

  const { SensitiveFieldFilterService } = loadEnterprisePackage();
  if (!SensitiveFieldFilterService) {
    throw new Error(
      '@novu/ee-shared-services does not export SensitiveFieldFilterService: update the .source submodule and rebuild it'
    );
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
