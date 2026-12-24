import { type FactoryProvider, Inject, Injectable } from '@nestjs/common';
import { ConversationActivityRepository, JobRepository, NotificationRepository } from '@novu/dal';
import { FeatureFlagsKeysEnum } from '@novu/shared';
import { env } from '../../config/env';
import { PinoLogger } from '../../logging';
import { SENSITIVE_FIELD_FILTER } from '../../utils/constants';
import { FeatureFlagsService } from '../feature-flags/feature-flags.service';

export { SENSITIVE_FIELD_FILTER };

/**
 * Sets the values of sensitive fields to `[filtered]` in the copies Novu keeps once nothing reads them any more. Every
 * read and write is scoped to the environment and organization given. Safe to call twice.
 */
export interface ISensitiveFieldFilter {
  /**
   * Filters each run with the list saved on its notification (`sensitiveFields`): the notification's `payload`,
   * `overrides` and `controls`, and its jobs' `payload`, `overrides`, `stepOutput` and digest data. Skips a run without
   * a list or one with a job that can still run. Read and written a batch at a time.
   */
  filterRuns(runs: { notificationIds: string[]; environmentId: string; organizationId: string }): Promise<void>;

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
  async filterRuns(): Promise<void> {}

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

/** A run, by ids that must be strings: an ObjectId organization id breaks the flag's context. */
type RunIds = { notificationId: string; environmentId: string; organizationId: string };

/**
 * Asks `SENSITIVE_FIELD_FILTER` to filter a run that may have just ended; the filter does nothing while a job of the run
 * can still run. A caller holding the run's own list passes it, and the run is filtered with it whatever the flag reads
 * now, since a run keeps its list for its whole life. For the others the organization's Data privacy flag is read in
 * memory first, so organizations without it pay no read. Best-effort: a failure is logged and never reaches the caller.
 */
@Injectable()
export class FilterRunIfDone {
  constructor(
    private featureFlagsService: FeatureFlagsService,
    @Inject(SENSITIVE_FIELD_FILTER) private sensitiveFieldFilter: ISensitiveFieldFilter,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute({ sensitiveFields, ...run }: RunIds & { sensitiveFields?: string[] }): Promise<void> {
    await this.filter(
      { notificationIds: [run.notificationId], environmentId: run.environmentId, organizationId: run.organizationId },
      !!sensitiveFields?.length
    );
  }

  /** `execute` for many runs of one environment, in one call to the filter. */
  async executeMany(runs: { notificationIds: string[]; environmentId: string; organizationId: string }): Promise<void> {
    await this.filter(runs, false);
  }

  private async filter(
    runs: { notificationIds: string[]; environmentId: string; organizationId: string },
    hasWords: boolean
  ): Promise<void> {
    if (runs.notificationIds.length === 0) {
      return;
    }

    try {
      if (hasWords || (await this.isDataPrivacyEnabled(runs.organizationId))) {
        await this.sensitiveFieldFilter.filterRuns(runs);
      }
    } catch (error: unknown) {
      this.logger.warn(
        // A broadcast cancel hands tens of thousands of runs: the first few identify it.
        {
          err: error,
          nv: { runCount: runs.notificationIds.length, notificationIds: runs.notificationIds.slice(0, 10) },
        },
        'Failed to filter the sensitive fields of workflow runs that may have ended'
      );
    }
  }

  private async isDataPrivacyEnabled(organizationId: string): Promise<boolean> {
    return this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
      defaultValue: false,
      organization: { _id: organizationId },
    });
  }
}

function isEnterprise(): boolean {
  return env.NOVU_ENTERPRISE === 'true' || env.CI_EE_TEST;
}

function loadEnterprisePackage(): EnterpriseSensitiveFieldFilterPackage {
  // biome-ignore lint/style/noCommonJs: a dynamic require keeps @novu/ee-shared-services optional for Community builds
  return require('@novu/ee-shared-services');
}
