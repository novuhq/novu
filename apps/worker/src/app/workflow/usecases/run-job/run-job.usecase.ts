import { forwardRef, Inject, Injectable, NotFoundException } from '@nestjs/common';
import {
  CreateExecutionDetails,
  CreateExecutionDetailsCommand,
  DetailEnum,
  FeatureFlagsService,
  GetSubscriberSchedule,
  GetSubscriberScheduleCommand,
  getEffectiveJobOverrides,
  getEffectiveJobPayload,
  getJobDigest,
  InMemoryLRUCacheService,
  InMemoryLRUCacheStore,
  Instrument,
  InstrumentUsecase,
  type ISensitiveFieldFilter,
  isRetryableWebhookFilterError,
  NotificationPayloadService,
  PinoLogger,
  SENSITIVE_FIELD_FILTER,
  StepRunV2Writer,
  StepTemplateHydrationService,
  StepTemplateHydrationStatus,
  StorageHelperService,
  TriggerAttachmentsService,
  type WorkflowForTrace,
  WorkflowRunService,
  WorkflowRunStatusEnum,
} from '@novu/application-generic';
import {
  JobEntity,
  JobRepository,
  JobStatusEnum,
  NotificationRepository,
  NotificationTemplateEntity,
  NotificationTemplateRepository,
  RUNNING_CLAIM_RENEW_INTERVAL_MS,
  SubscriberEntity,
  SubscriberRepository,
} from '@novu/dal';
import {
  ExecutionDetailsSourceEnum,
  ExecutionDetailsStatusEnum,
  FeatureFlagsKeysEnum,
  Schedule,
  StepTypeEnum,
} from '@novu/shared';
import { setUser } from '@sentry/node';
import { differenceInMilliseconds } from 'date-fns';
import { formatInTimeZone } from 'date-fns-tz';
import { PlatformException, shouldHaltOnStepFailure } from '../../../shared/utils';
import { AddJob } from '../add-job';
import { PartialNotificationEntity } from '../add-job/add-job.command';
import { ExecuteBridgeJob, ExecuteBridgeJobCommand } from '../execute-bridge-job';
import { ProcessUnsnoozeJob, ProcessUnsnoozeJobCommand } from '../process-unsnooze-job';
import { SendMessage, SendMessageCommand } from '../send-message';
import { SendMessageStatus } from '../send-message/send-message-type.usecase';
import { SetJobAsFailedCommand } from '../update-job-status/set-job-as.command';
import { SetJobAsFailed } from '../update-job-status/set-job-as-failed.usecase';
import { RunJobCommand } from './run-job.command';
import { calculateNextAvailableTime, isWithinSchedule } from './schedule-validator';

const nr = require('newrelic');

type SelectedWorkflowFields = Pick<NotificationTemplateEntity, 'steps'>;

const SELECTED_WORKFLOW_FIELDS_PROJECTION: Record<keyof SelectedWorkflowFields, 1> = {
  steps: 1,
} as const;

@Injectable()
export class RunJob {
  constructor(
    private jobRepository: JobRepository,
    private sendMessage: SendMessage,
    @Inject(forwardRef(() => AddJob)) private addJobUsecase: AddJob,
    @Inject(forwardRef(() => SetJobAsFailed)) private setJobAsFailed: SetJobAsFailed,
    private storageHelperService: StorageHelperService,
    private notificationRepository: NotificationRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private stepTemplateHydrationService: StepTemplateHydrationService,
    private processUnsnoozeJob: ProcessUnsnoozeJob,
    private workflowRunService: WorkflowRunService,
    private createExecutionDetails: CreateExecutionDetails,
    private getSubscriberSchedule: GetSubscriberSchedule,
    private logger: PinoLogger,
    private subscriberRepository: SubscriberRepository,
    private featureFlagsService: FeatureFlagsService,
    private executeBridgeJob: ExecuteBridgeJob,
    private inMemoryLRUCacheService: InMemoryLRUCacheService,
    private notificationPayloadService: NotificationPayloadService,
    private stepRunV2Writer: StepRunV2Writer,
    private triggerAttachmentsService: TriggerAttachmentsService,
    @Inject(SENSITIVE_FIELD_FILTER) private sensitiveFieldFilter: ISensitiveFieldFilter
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Existing job orchestration is outside this change.
  public async execute(command: RunJobCommand): Promise<JobEntity | undefined> {
    setUser({
      id: command.userId,
      organizationId: command.organizationId,
      environmentId: command.environmentId,
    });

    let job =
      command.job ?? (await this.jobRepository.findOne({ _id: command.jobId, _environmentId: command.environmentId }));
    if (!job) {
      throw new PlatformException(`Job with id ${command.jobId} not found`);
    }

    this.assignLogger(job);

    const { canceled, activeDigestFollower } = await this.delayedEventIsCanceled(job);

    if (canceled && !activeDigestFollower) {
      this.logger.trace({ nv: { canceled } }, `Job ${job._id} that had been delayed has been cancelled`);
      this.stepRunV2Writer.write(job);

      // Update workflow run delivery lifecycle after job cancellation
      await this.conditionallyUpdateDeliveryLifecycle(job, WorkflowRunStatusEnum.COMPLETED, undefined, null);

      return;
    }

    if (activeDigestFollower) {
      job = this.assignNewDigestExecutor(activeDigestFollower);
      this.assignLogger(job);
    }

    const claimed = await this.jobRepository.claimAsRunning(job._environmentId, job._id);
    if (!claimed) {
      this.logger.info(
        { nv: { jobId: job._id, currentStatus: job.status } },
        'Skipping job: could not atomically claim (freshly running, completed, or canceled by another worker)'
      );

      await this.resumeChainIfStrandedAfterCompletion(job);

      return;
    }
    job = claimed;

    this.stepRunV2Writer.write(claimed);

    nr.addCustomAttributes({
      transactionId: job.transactionId,
      environmentId: job._environmentId,
      organizationId: job._organizationId,
      jobId: job._id,
      jobType: job.type,
    });

    let shouldQueueNextJob = true;
    let isJobExtendedToSubscriberSchedule = false;
    let error: Error | undefined;
    let notification: PartialNotificationEntity | null = null;

    /*
     * Heartbeat: keep the RUNNING claim's lease fresh while this worker is
     * alive, so a slow-but-healthy execution that outlives the SQS visibility
     * timeout / BullMQ lock cannot be reclaimed by a redelivered message and
     * run twice. A stale lease then always means the claiming worker died.
     *
     * Created immediately before the try block — nothing throwable may sit
     * between here and the `finally` that clears it, or a failure would leak
     * the interval and renew the claim forever.
     */
    const claimHeartbeat = setInterval(() => {
      this.jobRepository.renewRunningClaim(claimed._environmentId, claimed._id).catch((renewError: unknown) => {
        this.logger.warn({ err: renewError, nv: { jobId: claimed._id } }, 'Failed to renew running claim lease');
      });
    }, RUNNING_CLAIM_RENEW_INTERVAL_MS);
    claimHeartbeat.unref();

    try {
      notification = await this.findNotification(job);

      if (!notification) {
        throw new PlatformException(`Notification with id ${job._notificationId} not found`);
      }

      const { isPayloadDedupEnabled, digestEvents } = await this.notificationPayloadService.prepareJobExecutionPayload(
        job,
        notification
      );
      // Overrides-dedup: hydrated in memory only, never written back to the job.
      job.overrides = getEffectiveJobOverrides(job, notification);
      // Same for the run's sensitive fields: the job schema has no such field, so it never reaches Mongo.
      job.sensitiveFields = notification.sensitiveFields;

      // Purely stateless jobs have no persisted workflow id. Synced workflows
      // triggered with an override `bridgeUrl` still have `_templateId`, but
      // step content comes from the bridge (`job.step.bridgeUrl`) — hydration
      // skips those stubs; every downstream consumer tolerates either shape.
      const workflow = job._templateId
        ? await this.getWorkflow(job._templateId, job._environmentId, job._organizationId, job.payload?.__source)
        : undefined;

      nr.addCustomAttributes({
        workflow: workflow?.name ?? job.identifier,
      });

      // Restore a lean step's full template up front (in memory only — never
      // written back) so every downstream consumer sees it (the
      // extend-to-schedule bridge call below and SendMessage). No-op for
      // full-snapshot / stateless jobs; the UNRESOLVED outcome is enforced
      // later, only for render-bound jobs.
      const stepTemplateHydration = await this.stepTemplateHydrationService.hydrateJobStep(job, workflow);

      /*
       * Both reads are reused by SendMessage: the global preference feeds the channel
       * preference evaluation and the subscriber feeds rendering, so neither is read twice.
       * The subscriber is read from the primary because the trigger may have just upserted it.
       */
      const [subscriberGlobalPreference, subscriber] = await Promise.all([
        this.getSubscriberSchedule.getSubscriberGlobalPreference(
          GetSubscriberScheduleCommand.create({
            environmentId: job._environmentId,
            organizationId: job._organizationId,
            _subscriberId: job._subscriberId,
            contextKeys: job.contextKeys,
          })
        ),
        this.subscriberRepository.findOne({
          _id: job._subscriberId,
          _environmentId: job._environmentId,
          _organizationId: job._organizationId,
        }),
      ]);
      const schedule = subscriberGlobalPreference?.schedule;
      const timezone = subscriber?.timezone;
      const isJobSubscriber = !!subscriber && subscriber.subscriberId === job.subscriberId;
      const isOutsideSubscriberSchedule = schedule?.isEnabled
        ? !isWithinSchedule(schedule, new Date(), timezone)
        : false;

      if (
        isOutsideSubscriberSchedule &&
        (await this.shouldExtendToSubscriberSchedule(job, notification.critical ?? false, subscriber, workflow))
      ) {
        this.logger.info(
          {
            jobId: job._id,
            subscriberId: job.subscriberId,
            stepType: job.type,
          },
          "The step was extended to the next available time in the subscriber's schedule"
        );

        isJobExtendedToSubscriberSchedule = await this.extendJobToNextAvailableSchedule(job, schedule, timezone);
        if (isJobExtendedToSubscriberSchedule) {
          shouldQueueNextJob = false;

          return;
        }
      }

      if (isOutsideSubscriberSchedule && !this.shouldSkipScheduleCheck(job, notification.critical)) {
        this.logger.info(
          {
            jobId: job._id,
            subscriberId: job.subscriberId,
            stepType: job.type,
          },
          "The step was skipped as it fell outside the subscriber's schedule"
        );

        const outsideScheduleCanceledJob = await this.jobRepository.updateStatus(
          job._environmentId,
          job._id,
          JobStatusEnum.CANCELED
        );

        this.stepRunV2Writer.write(outsideScheduleCanceledJob);

        await this.createExecutionDetails.execute(
          CreateExecutionDetailsCommand.create({
            ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
            detail: DetailEnum.SKIPPED_STEP_OUTSIDE_OF_THE_SCHEDULE,
            source: ExecutionDetailsSourceEnum.INTERNAL,
            status: ExecutionDetailsStatusEnum.SUCCESS,
            isTest: false,
            isRetry: false,
            raw: JSON.stringify({
              schedule,
              timezone,
            }),
          })
        );

        // Update delivery lifecycle only — use PROCESSING so the workflow status trace
        // is not emitted here. tryQueueNextJobs handles the single COMPLETED emission.
        await this.conditionallyUpdateDeliveryLifecycle(job, WorkflowRunStatusEnum.PROCESSING, workflow, notification);

        return;
      }

      await this.storageHelperService.getAttachments(job.payload?.attachments);

      if (this.isUnsnoozeJob(job)) {
        await this.processUnsnoozeJob.execute(
          ProcessUnsnoozeJobCommand.create({
            jobId: job._id,
            environmentId: job._environmentId,
            organizationId: job._organizationId,
          })
        );

        return;
      }

      // A render-bound job whose lean template could not be resolved anywhere
      // cannot produce a message — fail it before dispatch.
      if (stepTemplateHydration === StepTemplateHydrationStatus.UNRESOLVED) {
        await this.failUnresolvedStepTemplate(job);
      }

      const sendMessageResult = await this.sendMessage.execute(
        SendMessageCommand.create({
          identifier: job.identifier,
          payload: job.payload ?? {},
          overrides: job.overrides ?? {},
          step: job.step,
          transactionId: job.transactionId,
          notificationId: job._notificationId,
          _templateId: job._templateId,
          environmentId: job._environmentId,
          organizationId: job._organizationId,
          userId: job._userId,
          subscriberId: job.subscriberId,
          // backward compatibility - ternary needed to be removed once the queue renewed
          _subscriberId: job._subscriberId ? job._subscriberId : job.subscriberId,
          jobId: job._id,
          events: digestEvents,
          isPayloadDedupEnabled,
          job,
          tags: notification.tags || [],
          severity: notification.severity,
          statelessPreferences: job.preferences,
          contextKeys: job.contextKeys || [],
          workflow,
          /*
           * Handed over only when the lookup by internal id resolved the job's subscriber
           * (legacy jobs may lack `_subscriberId`); otherwise SendMessage reads both itself.
           */
          ...(isJobSubscriber && { subscriber, subscriberGlobalPreference }),
        })
      );

      // while we sending a message the job can me updated, like in digest case, therefore we want to have the most updated job
      job = sendMessageResult.job ?? job;

      if (sendMessageResult.status === 'success') {
        const completedJob = await this.jobRepository.updateStatus(
          job._environmentId,
          job._id,
          JobStatusEnum.COMPLETED
        );

        this.stepRunV2Writer.write(completedJob);

        // Update workflow run delivery lifecycle after successful step completion
        await this.conditionallyUpdateDeliveryLifecycle(job, WorkflowRunStatusEnum.PROCESSING, workflow, notification);
      } else if (sendMessageResult.status === 'failed') {
        const failedJob = await this.jobRepository.findOneAndUpdate(
          {
            _environmentId: job._environmentId,
            _id: job._id,
          },
          {
            $set: {
              status: JobStatusEnum.FAILED,
              error: sendMessageResult.errorMessage,
            },
          },
          { new: true }
        );

        this.stepRunV2Writer.write(failedJob);

        // Update delivery lifecycle only — use PROCESSING so the workflow status trace
        // is not emitted here. The finally block handles the single COMPLETED emission.
        await this.conditionallyUpdateDeliveryLifecycle(job, WorkflowRunStatusEnum.PROCESSING, workflow, notification);

        if (shouldHaltOnStepFailure(job) || sendMessageResult.shouldHalt) {
          shouldQueueNextJob = false;
          try {
            const cancelledJobs = await this.jobRepository.cancelPendingJobs({
              transactionId: job.transactionId,
              _environmentId: job._environmentId,
              _subscriberId: job._subscriberId,
              _templateId: job._templateId,
            });

            if (cancelledJobs.length > 0) {
              this.writeCanceledJobs(cancelledJobs);
              await this.createCanceledExecutionDetails(cancelledJobs);
            }
          } catch (cancellationError: unknown) {
            this.logger.error(
              { err: cancellationError, nv: { jobId: job._id, transactionId: job.transactionId } },
              'Failed to cancel pending jobs after step failure'
            );
          }
        }
      } else if (sendMessageResult.status === SendMessageStatus.SKIPPED) {
        const skippedSendJob = await this.jobRepository.updateStatus(
          job._environmentId,
          job._id,
          JobStatusEnum.CANCELED,
          sendMessageResult.deliveryLifecycleState
        );
        this.stepRunV2Writer.write(skippedSendJob);

        // Update workflow run delivery lifecycle after step skip/cancellation
        await this.conditionallyUpdateDeliveryLifecycle(job, WorkflowRunStatusEnum.PROCESSING, workflow, notification);
      }
    } catch (caughtError: unknown) {
      error = caughtError as Error;

      if (shouldHaltOnStepFailure(job) && !this.shouldBackoff(error)) {
        try {
          const cancelledJobs = await this.jobRepository.cancelPendingJobs({
            transactionId: job.transactionId,
            _environmentId: job._environmentId,
            _subscriberId: job._subscriberId,
            _templateId: job._templateId,
          });

          if (cancelledJobs.length > 0) {
            this.writeCanceledJobs(cancelledJobs);
            await this.createCanceledExecutionDetails(cancelledJobs);
          }
        } catch (cancellationError: unknown) {
          this.logger.error(
            { err: cancellationError, nv: { jobId: job._id, transactionId: job.transactionId } },
            'Failed to cancel pending jobs after step execution error'
          );
        }
      }

      if (shouldHaltOnStepFailure(job) || this.shouldBackoff(error)) {
        shouldQueueNextJob = false;
      }

      if (this.shouldBackoff(error)) {
        const releasedJob = await this.jobRepository.releaseRunningClaim(job._environmentId, job._id);
        this.stepRunV2Writer.write(releasedJob);
      }
      throw caughtError;
    } finally {
      clearInterval(claimHeartbeat);
      if (shouldQueueNextJob && !isJobExtendedToSubscriberSchedule) {
        await this.tryQueueNextJobs(job, notification, !!error);
      } else if (!isJobExtendedToSubscriberSchedule && !error) {
        // Update workflow run status based on step runs when halting on step failure.
        // Skip when an unexpected exception was thrown — the Bull worker's setJobAsFailed
        // will handle the final status to avoid duplicate traces.
        await this.workflowRunService.updateDeliveryLifecycle({
          workflowStatus: WorkflowRunStatusEnum.COMPLETED,
          notificationId: job._notificationId,
          environmentId: job._environmentId,
          organizationId: job._organizationId,
          _subscriberId: job._subscriberId,
          notification,
          currentJob: { type: job.type, _id: job._id },
          workflow: this.buildStatelessWorkflowForRuns(job),
        });
        // Remove the attachments if the job should not be queued
        await this.deleteChainAttachments(job, notification);
        await this.filterSensitiveFieldsAtRunEnd(job, notification);
      }
    }
  }

  @Instrument()
  private async findNotification(job: JobEntity): Promise<PartialNotificationEntity | null> {
    return this.notificationRepository.findOne(
      {
        _id: job._notificationId,
        _environmentId: job._environmentId,
      },
      {
        _id: 1,
        _templateId: 1,
        _organizationId: 1,
        _environmentId: 1,
        _subscriberId: 1,
        transactionId: 1,
        channels: 1,
        to: 1,
        payload: 1,
        overrides: 1,
        controls: 1,
        topics: 1,
        _digestedNotificationId: 1,
        createdAt: 1,
        severity: 1,
        critical: 1,
        contextKeys: 1,
        tags: 1,
        sensitiveFields: 1,
      }
    );
  }

  /**
   * If a completed job still has a stranded child, resume the chain. Two crash
   * windows leave a child stranded:
   * - PENDING child: the worker died after COMPLETED but before claiming the child.
   * - stale QUEUED child: the worker died after claimNextChildAsQueued but before
   *   AddJob enqueued it, so the child has no queue message. Staleness (lease TTL)
   *   distinguishes this from a child whose AddJob is still in flight; releasing it
   *   back to PENDING funnels both windows through the same recovery path.
   * No-op when there is no stranded child.
   */
  @Instrument()
  private async resumeChainIfStrandedAfterCompletion(job: JobEntity): Promise<void> {
    const currentJob = await this.jobRepository.findOne({ _id: job._id, _environmentId: job._environmentId }, 'status');
    if (currentJob?.status !== JobStatusEnum.COMPLETED) {
      return;
    }

    const pendingChild = await this.jobRepository.findOne(
      {
        _environmentId: job._environmentId,
        _parentId: job._id,
        status: JobStatusEnum.PENDING,
      },
      '_id'
    );
    const releasedChild = pendingChild
      ? null
      : await this.jobRepository.releaseStaleQueuedChildToPending(job._environmentId, job._id);
    this.stepRunV2Writer.write(releasedChild);

    const strandedChild = pendingChild ?? releasedChild;
    if (!strandedChild) {
      return;
    }

    this.logger.info(
      { nv: { jobId: job._id, strandedChildJobId: strandedChild._id } },
      'Redelivered completed job still has a stranded child: resuming the workflow chain'
    );

    const notification = await this.findNotification(job);

    await this.tryQueueNextJobs(job, notification);
  }

  @Instrument()
  private async getWorkflow(
    templateId: string,
    environmentId: string,
    organizationId: string,
    source?: string
  ): Promise<NotificationTemplateEntity> {
    const workflow = await this.inMemoryLRUCacheService.get(
      InMemoryLRUCacheStore.WORKFLOW,
      `${environmentId}:${templateId}`,
      async () => {
        const result = await this.notificationTemplateRepository.findById(templateId, environmentId);

        return result;
      },
      {
        environmentId,
        organizationId,
        skipCache: !!source,
      }
    );

    if (!workflow) {
      throw new NotFoundException(`Workflow ${templateId} not found`);
    }

    return workflow;
  }

  /**
   * A lean channel step whose message template is gone everywhere (live
   * workflow, direct lookup, and soft-deleted) cannot render — record the
   * failure and abort, consistent with the job's other lifecycle details.
   */
  private async failUnresolvedStepTemplate(job: JobEntity): Promise<never> {
    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
        detail: DetailEnum.MESSAGE_CONTENT_NOT_GENERATED,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.FAILED,
        isTest: false,
        isRetry: false,
        raw: JSON.stringify({
          error: 'Message template for the step could not be resolved for rendering',
          messageTemplateId: job.step._templateId,
          stepId: job.step.stepId,
          type: job.step.template?.type,
        }),
      })
    );

    throw new PlatformException(
      `Message template ${job.step._templateId} for job ${job._id} could not be resolved while hydrating the step`
    );
  }

  public isUnsnoozeJob(job: JobEntity): boolean {
    return job.type === StepTypeEnum.IN_APP && !!job.delay && !!job.payload?.unsnooze;
  }

  /**
   * Attempts to queue subsequent jobs in the workflow chain.
   * If queueNextJob.execute returns undefined, we stop the workflow.
   * Otherwise, we continue trying to queue the next job in the chain.
   *
   * @param hasCurrentJobError - If true, the current job failed with an error. When the workflow
   *   ends (no next job), we skip creating the status trace here and let setJobAsFailed handle it
   *   to avoid duplicate traces and ensure correct error status.
   */
  // biome-ignore lint/complexity/noExcessiveCognitiveComplexity: Existing chain-queueing logic is outside this change.
  private async tryQueueNextJobs(
    job: JobEntity,
    notification?: PartialNotificationEntity | null,
    hasCurrentJobError = false
  ): Promise<void> {
    let currentJob: JobEntity | null = job;
    let nextJob: JobEntity | null = null;
    if (!currentJob) {
      return;
    }

    let shouldContinueQueueNextJob = true;

    while (shouldContinueQueueNextJob) {
      try {
        if (!currentJob) {
          return;
        }

        nextJob = await this.jobRepository.claimNextChildAsQueued(currentJob._environmentId, currentJob._id);
        this.stepRunV2Writer.write(nextJob);

        if (!nextJob) {
          if (!hasCurrentJobError) {
            // Update workflow run status when there is no next job (workflow complete successfully)
            await this.workflowRunService.updateDeliveryLifecycle({
              workflowStatus: WorkflowRunStatusEnum.COMPLETED,
              notificationId: currentJob._notificationId,
              environmentId: currentJob._environmentId,
              organizationId: currentJob._organizationId,
              _subscriberId: currentJob._subscriberId,
              notification,
              currentJob: { type: currentJob.type, _id: currentJob._id },
            });

            /*
             * The chain is finished, so no later step needs the stored
             * attachments anymore. Cleaned up from the executed job rather than
             * the chain cursor, which may be a skipped tail step whose payload
             * was never hydrated. Skipped when the current job errored, so its
             * retries still find the files.
             */
            await this.deleteChainAttachments(job, notification);
            await this.filterSensitiveFieldsAtRunEnd(job, notification);
          }

          return;
        }

        const addJobResult = await this.addJobUsecase.execute({
          userId: nextJob._userId,
          environmentId: nextJob._environmentId,
          organizationId: nextJob._organizationId,
          jobId: nextJob._id,
          job: nextJob,
          notification,
        });

        if (addJobResult.stepStatus === JobStatusEnum.SKIPPED) {
          const skippedJob = await this.jobRepository.findOneAndUpdate(
            {
              _id: nextJob._id,
              _environmentId: nextJob._environmentId,
              _organizationId: nextJob._organizationId,
            },
            { $set: { status: JobStatusEnum.SKIPPED } },
            { new: true }
          );

          this.stepRunV2Writer.write(skippedJob);

          await this.createExecutionDetails.execute(
            CreateExecutionDetailsCommand.create({
              ...CreateExecutionDetailsCommand.getDetailsFromJob(nextJob),
              detail: DetailEnum.SKIPPED_STEP_BY_CONDITIONS,
              source: ExecutionDetailsSourceEnum.INTERNAL,
              status: ExecutionDetailsStatusEnum.SUCCESS,
              isTest: false,
              isRetry: false,
            })
          );

          // Update workflow run delivery lifecycle after step skip
          await this.conditionallyUpdateDeliveryLifecycle(
            nextJob,
            WorkflowRunStatusEnum.PROCESSING,
            undefined,
            notification
          );

          currentJob = nextJob; // if skipped, continue to the next job
        } else {
          shouldContinueQueueNextJob = false;
        }

        if (addJobResult.workflowStatus === WorkflowRunStatusEnum.COMPLETED) {
          await this.workflowRunService.updateDeliveryLifecycle({
            workflowStatus: WorkflowRunStatusEnum.COMPLETED,
            notificationId: nextJob._notificationId,
            environmentId: nextJob._environmentId,
            organizationId: nextJob._organizationId,
            _subscriberId: nextJob._subscriberId,
            notification,
            currentJob: { type: nextJob.type, _id: nextJob._id },
          });
        }

        if (addJobResult.workflowStatus === WorkflowRunStatusEnum.ERROR) {
          // AddJob failed the next step and nothing queues the steps after it, so the chain ends here.
          await this.endChainAfterFailedStep(job, nextJob, notification);
        } else if (this.hasThrottleEndedRun(nextJob, addJobResult)) {
          await this.filterSensitiveFieldsAtRunEnd(job, notification);
        }
      } catch (error: unknown) {
        if (!nextJob) {
          // Fallback: update workflow run status if nextJob is unexpectedly missing
          // (should not occur due to prior nextJob check in loop)
          await this.workflowRunService.updateDeliveryLifecycle({
            workflowStatus: WorkflowRunStatusEnum.COMPLETED,
            notificationId: currentJob._notificationId,
            environmentId: currentJob._environmentId,
            organizationId: currentJob._organizationId,
            _subscriberId: currentJob._subscriberId,
            notification,
            currentJob: { type: currentJob.type, _id: currentJob._id },
          });

          return;
        }

        const jobAfterNext: Pick<JobEntity, '_id'> | null = await this.jobRepository.findOne(
          {
            _environmentId: nextJob._environmentId,
            _parentId: nextJob._id,
          },
          '_id'
        );

        const isHaltingWorkflow = shouldHaltOnStepFailure(nextJob) && !this.shouldBackoff(error as Error);
        const isLastJobFailed = !jobAfterNext || isHaltingWorkflow;

        await this.setJobAsFailed.execute(
          SetJobAsFailedCommand.create({
            environmentId: nextJob._environmentId,
            jobId: nextJob._id,
            organizationId: nextJob._organizationId,
            userId: nextJob._userId,
            isLastJobFailed,
          }),
          error as Error
        );

        // The retryable case keeps the chain, and its attachments, for the retry.
        if (isHaltingWorkflow) {
          await this.endChainAfterFailedStep(job, nextJob, notification);
        }

        if (shouldHaltOnStepFailure(nextJob) || this.shouldBackoff(error as Error)) {
          return;
        }

        currentJob = nextJob;
      }
    }
  }

  /**
   * Reports a finished workflow chain as done with the trigger attachments. The
   * files are shared by every subscriber of the trigger, so they are deleted
   * only once the last one is done (see TriggerAttachmentsService). Under
   * payload-dedup the payload lives on the parent notification when the job
   * carries none.
   *
   * Best-effort by design: the job and the workflow run are already marked
   * completed by the time this runs, so a storage failure must not escape and
   * push the chain down a failure path that would rewrite that state.
   */
  private async deleteChainAttachments(job: JobEntity, notification?: PartialNotificationEntity | null): Promise<void> {
    // Left as a local: writing it back would put a payload on a job that
    // payload-dedup deliberately persists without one.
    const payload: JobEntity['payload'] = getEffectiveJobPayload(job, notification);

    try {
      await this.triggerAttachmentsService.releaseReader(
        {
          organizationId: job._organizationId,
          environmentId: job._environmentId,
          transactionId: job.transactionId,
          attachments: payload?.attachments,
        },
        job.subscriberId
      );
    } catch (error: unknown) {
      this.logger.warn(
        { err: error, nv: { jobId: job._id, transactionId: job.transactionId } },
        'Failed to delete the attachments of a finished workflow chain'
      );
    }
  }

  /**
   * Sets the run's sensitive fields to `[filtered]` in its notification and jobs once its chain is over. Called after
   * the last job's final status is stored, since the filter does nothing while a job of the run is pending, queued,
   * running or delayed. Runs without sensitive fields skip it, so they pay nothing. Best-effort like
   * deleteChainAttachments: a failure is logged and never fails the job.
   */
  private async filterSensitiveFieldsAtRunEnd(
    job: JobEntity,
    notification?: PartialNotificationEntity | null
  ): Promise<void> {
    if (!notification?.sensitiveFields?.length) {
      return;
    }

    try {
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

  /**
   * Ends the chain after `failedJob`, a step queued after `job`, failed and the steps after it won't run: cancels them,
   * then releases the attachments and filters the run, which waits while a step is pending.
   */
  private async endChainAfterFailedStep(
    job: JobEntity,
    failedJob: JobEntity,
    notification?: PartialNotificationEntity | null
  ): Promise<void> {
    try {
      const cancelledJobs = await this.jobRepository.cancelPendingJobs({
        transactionId: failedJob.transactionId,
        _environmentId: failedJob._environmentId,
        _subscriberId: failedJob._subscriberId,
        _templateId: failedJob._templateId,
      });

      if (cancelledJobs.length > 0) {
        this.writeCanceledJobs(cancelledJobs);
        await this.createCanceledExecutionDetails(cancelledJobs);
      }
    } catch (cancellationError: unknown) {
      this.logger.error(
        { err: cancellationError, nv: { jobId: failedJob._id, transactionId: failedJob.transactionId } },
        'Failed to cancel pending jobs after next job failure'
      );
    }

    await this.deleteChainAttachments(job, notification);
    await this.filterSensitiveFieldsAtRunEnd(job, notification);
  }

  /**
   * A throttle that reports completed skipped the steps after it, so the run is over. A digest that reports completed
   * doesn't end the run: a merged one ends with its owner's, a skipped one queued the step after it.
   */
  private hasThrottleEndedRun(
    nextJob: JobEntity,
    { workflowStatus }: Pick<Awaited<ReturnType<AddJob['execute']>>, 'workflowStatus'>
  ): boolean {
    return workflowStatus === WorkflowRunStatusEnum.COMPLETED && nextJob.type === StepTypeEnum.THROTTLE;
  }

  private writeCanceledJobs(cancelledJobs: JobEntity[]): void {
    const [firstJob] = cancelledJobs;

    this.stepRunV2Writer.writeByIds({
      environmentId: firstJob._environmentId,
      organizationId: firstJob._organizationId,
      jobIds: cancelledJobs.map((cancelledJob) => cancelledJob._id),
    });
  }

  private async createCanceledExecutionDetails(cancelledJobs: JobEntity[]): Promise<void> {
    for (const cancelledJob of cancelledJobs) {
      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(cancelledJob),
          detail: DetailEnum.STEP_CANCELED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.FAILED,
          isTest: false,
          isRetry: false,
        })
      );
    }
  }

  private assignLogger(job: JobEntity) {
    try {
      if (this.logger) {
        // The standard worker binds the environment and organization ids when the job starts.
        this.logger.assign({
          transactionId: job.transactionId,
          jobId: job._id,
        });
      }
    } catch (e) {
      this.logger.error({ err: e }, 'Failed to assign logger');
    }
  }

  /*
   * If the following condition is met,
   * - transactions were merged to the main delayed digest.
   * - the main delayed digest was canceled.
   * that mean that we need to assign a new active digest follower job to replace it.
   * so from now on we will continue the follower transaction as main digest job.
   */
  private assignNewDigestExecutor(activeDigestFollower: JobEntity): JobEntity {
    return activeDigestFollower;
  }

  @Instrument()
  private async delayedEventIsCanceled(
    job: JobEntity
  ): Promise<{ canceled: boolean; activeDigestFollower: JobEntity | null }> {
    let activeDigestFollower: JobEntity | null = null;

    if (job.type !== StepTypeEnum.DIGEST && job.type !== StepTypeEnum.DELAY && job.type !== StepTypeEnum.THROTTLE) {
      return { canceled: false, activeDigestFollower };
    }

    const canceled = job.status === JobStatusEnum.CANCELED;

    if (job.status === JobStatusEnum.CANCELED) {
      activeDigestFollower = await this.activeDigestMainFollowerExist(job);
    }

    return { canceled, activeDigestFollower };
  }

  @Instrument()
  private async activeDigestMainFollowerExist(job: JobEntity): Promise<JobEntity | null> {
    if (job.type !== StepTypeEnum.DIGEST) {
      return null;
    }

    const { digestKey, digestValue } = getJobDigest(job);

    const jobQuery: Partial<JobEntity> & { _environmentId: string } = {
      _environmentId: job._environmentId,
      _organizationId: job._organizationId,
      _mergedDigestId: null,
      status: JobStatusEnum.DELAYED,
      type: StepTypeEnum.DIGEST,
      _subscriberId: job._subscriberId,
      _templateId: job._templateId,
    };

    if (digestKey && digestValue) {
      // Payload-dedup jobs persist `digest.digestValue`; legacy digest jobs
      // (created before it was persisted) still carry the value in the trigger
      // payload, so fall back to matching it there. Without this, a canceled
      // legacy delayed digest wouldn't find its follower and the chain stalls.
      (jobQuery as Record<string, unknown>).$or = [
        { 'digest.digestValue': digestValue },
        { [`payload.${digestKey}`]: digestValue },
      ];
    }

    return await this.jobRepository.findOne(jobQuery);
  }

  public shouldBackoff(error: Error): boolean {
    return isRetryableWebhookFilterError(error);
  }

  /**
   * Checks if there are any remaining action steps (delay, digest, throttle) in the workflow
   * we skip updating the delivery lifecycle to avoid unnecessary calculations for workflows that will complete quickly and update only the last step.
   */
  private async hasRemainingActionSteps(job: JobEntity, workflow: SelectedWorkflowFields): Promise<boolean> {
    if (!workflow || !workflow.steps) {
      return false;
    }

    // Find the current step index in the workflow
    const currentStepIndex = workflow.steps.findIndex((step) => step._id === job.step?._id);

    if (currentStepIndex === -1) {
      return false;
    }

    // Check if any remaining steps after the current one are action steps
    const remainingSteps = workflow.steps.slice(currentStepIndex + 1);

    return remainingSteps.some((step) => {
      // Check if step has a template with action step type
      if (step.template?.type) {
        return (
          step.template.type === StepTypeEnum.CUSTOM ||
          step.template.type === StepTypeEnum.HTTP_REQUEST ||
          step.template.type === StepTypeEnum.DELAY ||
          step.template.type === StepTypeEnum.DIGEST ||
          step.template.type === StepTypeEnum.THROTTLE
        );
      }
      return false;
    });
  }

  /**
   * Checks if the current job step is the last step in the workflow
   */
  private async isLastStepInWorkflow(job: JobEntity, workflow: SelectedWorkflowFields): Promise<boolean> {
    if (!workflow || !workflow.steps) {
      return false;
    }

    // Find the current step index in the workflow
    const currentStepIndex = workflow.steps.findIndex((step) => step._id === job.step?._id);

    if (currentStepIndex === -1) {
      return false;
    }

    // Check if this is the last step in the workflow
    return currentStepIndex === workflow.steps.length - 1;
  }

  /**
   * Conditionally updates the delivery lifecycle based on workflow state and feature flags.
   *
   * When IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED is ON:
   * - Optimizes by skipping updates when there are no remaining action steps (delay, digest, etc.)
   * - Also skips for the last step since finalization handles it via state machine transitions
   * - The transition-based approach correctly handles "all at once" finalization scenarios
   *
   * When IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED is OFF:
   * - Always calls updateDeliveryLifecycle for channel steps
   * - The legacy shouldCreateTrace logic requires incremental calls to work correctly
   *   (it checks for length === 1 to prevent duplicates)
   */
  private async conditionallyUpdateDeliveryLifecycle(
    job: JobEntity,
    workflowStatus: WorkflowRunStatusEnum,
    workflow?: NotificationTemplateEntity,
    notification?: PartialNotificationEntity | null
  ): Promise<void> {
    this.logger.debug({ nv: { job } }, 'Conditionally updating delivery lifecycle');

    if (
      job.type === StepTypeEnum.TRIGGER ||
      job.type === StepTypeEnum.DELAY ||
      job.type === StepTypeEnum.DIGEST ||
      job.type === StepTypeEnum.CUSTOM ||
      job.type === StepTypeEnum.THROTTLE
    ) {
      return;
    }

    const isTransitionEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_DELIVERY_LIFECYCLE_TRANSITION_ENABLED,
      organization: { _id: job._organizationId },
      environment: { _id: job._environmentId },
      defaultValue: false,
    });

    // Stateless (bridge-URL) jobs have no persisted workflow to analyze —
    // skip the last-step/action-step optimizations and update unconditionally.
    if (isTransitionEnabled && job._templateId) {
      const workflowWithSteps: SelectedWorkflowFields | null =
        workflow ??
        (await this.notificationTemplateRepository.findOne(
          {
            _id: job._templateId,
            _environmentId: job._environmentId,
          },
          SELECTED_WORKFLOW_FIELDS_PROJECTION
        ));

      if (!workflowWithSteps || !workflowWithSteps.steps) {
        return;
      }

      const isLastStep = await this.isLastStepInWorkflow(job, workflowWithSteps);
      if (isLastStep) {
        this.logger.trace(
          { nv: { jobId: job._id, stepId: job.step?._id } },
          'Skipping delivery lifecycle update for last step in workflow (transition enabled)'
        );

        return;
      }

      const hasActionSteps = await this.hasRemainingActionSteps(job, workflowWithSteps);

      if (!hasActionSteps) {
        this.logger.trace(
          { nv: { jobId: job._id, stepId: job.step?._id } },
          'Skipping delivery lifecycle update - no remaining action steps (transition enabled)'
        );

        return;
      }
    }

    await this.workflowRunService.updateDeliveryLifecycle({
      workflowStatus,
      notificationId: job._notificationId,
      environmentId: job._environmentId,
      organizationId: job._organizationId,
      _subscriberId: job._subscriberId,
      notification,
      currentJob: { type: job.type, _id: job._id },
      workflow: workflow ?? this.buildStatelessWorkflowForRuns(job),
    });
  }

  /**
   * Stateless (bridge-URL) jobs have no notification template in Mongo, which
   * the workflow-run analytics need for name/trigger metadata. Derive them
   * from the job so local-mode runs still resolve in the activity feed.
   */
  private buildStatelessWorkflowForRuns(job: JobEntity): WorkflowForTrace | undefined {
    if (job._templateId) {
      return undefined;
    }

    return {
      name: job.identifier,
      triggers: [{ identifier: job.identifier }],
    };
  }

  private shouldSkipScheduleCheck(job: JobEntity, critical: boolean | undefined): boolean {
    // always deliver in-app messages or critical messages
    // let trigger, digest, delay and http-request finish their execution
    if (
      job.type === StepTypeEnum.TRIGGER ||
      job.type === StepTypeEnum.IN_APP ||
      job.type === StepTypeEnum.DELAY ||
      job.type === StepTypeEnum.DIGEST ||
      job.type === StepTypeEnum.HTTP_REQUEST ||
      critical
    ) {
      return true;
    }

    return false;
  }

  private async shouldExtendToSubscriberSchedule(
    job: JobEntity,
    critical: boolean,
    subscriber: SubscriberEntity | null,
    workflow?: NotificationTemplateEntity
  ): Promise<boolean> {
    // should only extend to schedule for delay and digest when the workflow is not critical
    if ((job.type === StepTypeEnum.DELAY || job.type === StepTypeEnum.DIGEST) && !critical) {
      /*
       * Send the same payload and subscriber the step's bridge call in AddJob sends: the
       * framework validates the payload against the workflow's `payloadSchema` before it
       * runs the step, so an empty payload fails any schema with a required field.
       */
      const bridgeResponse = await this.executeBridgeJob.execute(
        ExecuteBridgeJobCommand.create({
          environmentId: job._environmentId,
          organizationId: job._organizationId,
          userId: job._userId,
          identifier: job.identifier,
          jobId: job._id,
          job: job,
          variables: {
            payload: job.payload,
            ...(subscriber && { subscriber }),
          },
          workflow,
        })
      );
      const extendToSchedule = bridgeResponse?.outputs?.extendToSchedule as boolean | undefined;
      return extendToSchedule ?? false;
    }

    return false;
  }

  private async extendJobToNextAvailableSchedule(
    job: JobEntity,
    schedule?: Schedule,
    timezone?: string
  ): Promise<boolean> {
    const MAX_EXTENSIONS = 3; // maximum number of schedule extensions allowed
    const currentExtensions = job.scheduleExtensionsCount ?? 0;

    if (currentExtensions >= MAX_EXTENSIONS) {
      this.logger.warn(
        {
          jobId: job._id,
          subscriberId: job.subscriberId,
          stepType: job.type,
          extensions: currentExtensions,
        },
        'Maximum number of schedule extensions reached, sending the message'
      );

      await this.createExecutionDetails.execute(
        CreateExecutionDetailsCommand.create({
          ...CreateExecutionDetailsCommand.getDetailsFromJob(job),
          detail: DetailEnum.SKIPPED_STEP_MAX_EXTENSIONS_REACHED,
          source: ExecutionDetailsSourceEnum.INTERNAL,
          status: ExecutionDetailsStatusEnum.SUCCESS,
          isTest: false,
          isRetry: false,
        })
      );

      return false;
    }

    const nextAvailableTime = calculateNextAvailableTime(schedule, new Date(), timezone);
    const delayMs = Math.max(0, differenceInMilliseconds(nextAvailableTime, new Date()));

    if (delayMs === 0) {
      return false;
    }

    await this.jobRepository.updateOne(
      {
        _id: job._id,
        _environmentId: job._environmentId,
      },
      {
        $set: {
          scheduleExtensionsCount: currentExtensions + 1,
          status: JobStatusEnum.DELAYED,
          waitUntil: nextAvailableTime.toISOString(),
        },
      }
    );

    const updatedJob = await this.jobRepository.findOne({
      _id: job._id,
      _environmentId: job._environmentId,
    });

    if (!updatedJob) {
      throw new PlatformException(`Job with id ${job._id} not found`);
    }

    this.stepRunV2Writer.write(updatedJob);

    await this.createExecutionDetails.execute(
      CreateExecutionDetailsCommand.create({
        ...CreateExecutionDetailsCommand.getDetailsFromJob(updatedJob),
        detail: DetailEnum.STEP_EXTENDED_TO_SCHEDULE,
        source: ExecutionDetailsSourceEnum.INTERNAL,
        status: ExecutionDetailsStatusEnum.PENDING,
        isTest: false,
        isRetry: false,
        raw: JSON.stringify({
          delayMs,
          nextAvailableTime: timezone
            ? formatInTimeZone(nextAvailableTime, timezone, 'yyyy-MM-dd HH:mm:ss zzz')
            : nextAvailableTime.toISOString(),
          timezone,
          schedule,
          scheduleExtensionsCount: currentExtensions + 1,
          maxScheduleExtensions: MAX_EXTENSIONS,
        }),
      })
    );

    // re-queue the job with the new delay
    await this.addJobUsecase.queueJob({
      job: updatedJob,
      delay: delayMs,
      untilDate: nextAvailableTime,
      timezone,
    });

    this.logger.info(
      {
        jobId: updatedJob._id,
        subscriberId: updatedJob.subscriberId,
        stepType: updatedJob.type,
        delayMs,
        nextAvailableTime: nextAvailableTime.toISOString(),
        scheduleExtensionsCount: currentExtensions + 1,
        maxExtensions: MAX_EXTENSIONS,
      },
      'Step was extended to the next available time in the subscriber schedule'
    );

    return true;
  }
}
