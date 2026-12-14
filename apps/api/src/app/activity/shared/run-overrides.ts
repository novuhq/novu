import { JobEntity, JobRepository } from '@novu/dal';
import { TriggerOverrides } from '@novu/shared';

/**
 * The trigger overrides of a workflow run: the ones stored on its notification, else the first job's.
 * BACKWARD COMPATIBILITY: runs created before overrides were stored on the notification only carry them
 * on their jobs.
 */
export async function getRunOverrides(
  jobRepository: JobRepository,
  run: { notificationOverrides?: TriggerOverrides; transactionId: string; environmentId: string }
): Promise<TriggerOverrides> {
  if (run.notificationOverrides && Object.keys(run.notificationOverrides).length > 0) {
    return run.notificationOverrides;
  }

  const jobs: Pick<JobEntity, 'overrides'>[] = await jobRepository.find(
    {
      transactionId: run.transactionId,
      _environmentId: run.environmentId,
    },
    'overrides'
  );

  const firstWithOverrides = jobs.find((job) => job.overrides && Object.keys(job.overrides).length > 0);

  return firstWithOverrides?.overrides ?? {};
}
