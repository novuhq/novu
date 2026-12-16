import { Inject, Injectable } from '@nestjs/common';
import {
  FeatureFlagsService,
  type ISensitiveFieldFilter,
  PinoLogger,
  SENSITIVE_FIELD_FILTER,
} from '@novu/application-generic';
import { FeatureFlagsKeysEnum } from '@novu/shared';

/** The job whose final status was just stored, and its run, as strings (the flag key must be one). */
export type FinishedJobRun = {
  jobId: string;
  notificationId: string;
  environmentId: string;
  organizationId: string;
};

/**
 * Asks the sensitive field filter to set a run's sensitive fields to `[filtered]` after one of its jobs reached its
 * final status; the filter does nothing while a job of the run can still run. There's no notification here to read the
 * run's list from, so the in-memory Data privacy flag comes first and organizations without it pay no read.
 * Best-effort: a failure is logged and never reaches the caller.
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

  public async execute({ jobId, notificationId, environmentId, organizationId }: FinishedJobRun): Promise<void> {
    try {
      const isDataPrivacyEnabled = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
        defaultValue: false,
        organization: { _id: organizationId },
      });

      if (!isDataPrivacyEnabled) {
        return;
      }

      await this.sensitiveFieldFilter.filterRun({ notificationId, environmentId, organizationId });
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, nv: { jobId, notificationId } },
        'Failed to filter the sensitive fields of a workflow run after one of its jobs finished'
      );
    }
  }
}
