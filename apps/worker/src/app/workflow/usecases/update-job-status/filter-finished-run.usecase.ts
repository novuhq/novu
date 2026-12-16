import { Inject, Injectable } from '@nestjs/common';
import {
  FeatureFlagsService,
  type ISensitiveFieldFilter,
  PinoLogger,
  SENSITIVE_FIELD_FILTER,
} from '@novu/application-generic';
import { JobEntity } from '@novu/dal';
import { FeatureFlagsKeysEnum } from '@novu/shared';

/**
 * Sets a run's sensitive fields to `[filtered]` after one of its jobs reached its final status outside RunJob's chain
 * ends: a failed job, or a completed unsnooze job. The filter itself does nothing while a job of the run can still run.
 * There's no notification here to read the run's list from, so the in-memory Data privacy flag comes first and
 * organizations without it pay no read. Best-effort: a failure is logged and never reaches the caller.
 */
@Injectable()
export class FilterFinishedRun {
  constructor(
    private featureFlagsService: FeatureFlagsService,
    @Inject(SENSITIVE_FIELD_FILTER) private sensitiveFieldFilter: ISensitiveFieldFilter,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  public async execute(job: Pick<JobEntity, '_id' | '_notificationId' | '_environmentId' | '_organizationId'>) {
    try {
      const isDataPrivacyEnabled = await this.featureFlagsService.getFlag({
        key: FeatureFlagsKeysEnum.IS_DATA_PRIVACY_ENABLED,
        defaultValue: false,
        organization: { _id: job._organizationId },
      });

      if (!isDataPrivacyEnabled) {
        return;
      }

      await this.sensitiveFieldFilter.filterRun({
        notificationId: job._notificationId,
        environmentId: job._environmentId,
        organizationId: job._organizationId,
      });
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, nv: { jobId: job._id, notificationId: job._notificationId } },
        'Failed to filter the sensitive fields of a finished workflow run'
      );
    }
  }
}
