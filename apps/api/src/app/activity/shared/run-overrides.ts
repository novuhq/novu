import { PinoLogger } from '@novu/application-generic';
import { JobEntity, JobRepository } from '@novu/dal';

/**
 * The trigger overrides of a workflow run: the ones stored on its notification, else the first job's.
 * BACKWARD COMPATIBILITY: runs created before overrides were stored on the notification only carry them
 * on their jobs.
 */
export async function getRunOverrides(
  { jobRepository, logger }: { jobRepository: JobRepository; logger: PinoLogger },
  run: { notificationOverrides?: Record<string, unknown> | null; transactionId: string; environmentId: string }
): Promise<Record<string, unknown>> {
  if (run.notificationOverrides && Object.keys(run.notificationOverrides).length > 0) {
    return run.notificationOverrides;
  }

  try {
    const jobs: Pick<JobEntity, 'overrides'>[] = await jobRepository.find(
      {
        transactionId: run.transactionId,
        _environmentId: run.environmentId,
      },
      'overrides'
    );

    const firstWithOverrides = jobs.find((job) => job.overrides && Object.keys(job.overrides).length > 0);

    return firstWithOverrides?.overrides ?? {};
  } catch (error) {
    logger.warn({ error: error.message, transactionId: run.transactionId }, 'Failed to get job overrides data');

    return {};
  }
}
