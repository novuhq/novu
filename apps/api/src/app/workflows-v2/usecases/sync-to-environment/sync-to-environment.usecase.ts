import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  AuditLogService,
  type AuditScope,
  FeatureFlagsService,
  GetWorkflowCommand,
  GetWorkflowUseCase,
  Instrument,
  InstrumentUsecase,
  ResolveAgentInboundAddresses,
  runWithoutAuditRecording,
  SendWebhookMessage,
  StepResponseDto,
  UpsertStepDataCommand,
  UpsertWorkflowCommand,
  UpsertWorkflowDataCommand,
  UpsertWorkflowUseCase,
  WorkflowPreferencesDto,
  WorkflowResponseDto,
  workflowResource,
} from '@novu/application-generic';
import {
  BaseRepository,
  ClientSession,
  EnvironmentRepository,
  LocalizationResourceEnum,
  NotificationTemplateRepository,
  PreferencesEntity,
  PreferencesRepository,
} from '@novu/dal';
import {
  AuditActionEnum,
  FeatureFlagsKeysEnum,
  PreferencesTypeEnum,
  ResourceOriginEnum,
  StepTypeEnum,
  WebhookEventEnum,
  WebhookObjectTypeEnum,
  WorkflowCreationSourceEnum,
} from '@novu/shared';
import {
  SyncAgentToEnvironment,
  SyncAgentToEnvironmentCommand,
} from '../../../agents/management/usecases/sync-agent-to-environment';
import {
  LayoutSyncToEnvironmentCommand,
  LayoutSyncToEnvironmentUseCase,
} from '../../../layouts-v2/usecases/sync-to-environment';
import {
  SyncStepResolverToEnvironmentCommand,
  SyncStepResolverToEnvironmentUsecase,
} from '../../../step-resolvers/usecases/sync-step-resolver-to-environment';
import { WorkflowNotSyncableException } from '../../exceptions/workflow-not-syncable-exception';
import { copyEach } from './copy-each';
import { SyncToEnvironmentCommand } from './sync-to-environment.command';

export const SYNCABLE_WORKFLOW_ORIGINS = [ResourceOriginEnum.NOVU_CLOUD];

/** How far a publish got, for its audit event: what of it reached the target environment. */
type PublishProgress = {
  source?: WorkflowResponseDto;
  layouts?: string[];
  agent?: string;
  published?: WorkflowResponseDto;
};

/** The layouts and agent a workflow takes into the target environment with it, as its steps and settings name them. */
export type WorkflowParts = { layouts: string[]; agent?: string };

/**
 * Hears about the layouts and agent a publish copies along with a workflow: before it copies them, and once they reached
 * the target. An environment publish lists the ones that changed in its audit event.
 */
export interface WorkflowPartsListener {
  beforeCopying(parts: WorkflowParts): Promise<void>;
  copied(parts: WorkflowParts): void;
}

type PublishDetails = {
  fromEnvironment: { id: string; name?: string };
  failed?: boolean;
  layouts?: string[];
  agent?: string;
};

/**
 * This usecase is used to sync a workflow from one environment to another.
 * It will create a new workflow in the target environment if it doesn't exist, or update it if it does.
 * The cloning of the workflow to the target environment includes:
 * - the workflow (NotificationTemplateEntity) + steps
 * - the preferences (PreferencesEntity)
 * - the control values (ControlValuesEntity)
 * - the message template (MessageTemplateEntity)
 * - the payload schema and validation settings
 */
@Injectable()
export class SyncToEnvironmentUseCase {
  constructor(
    private getWorkflowUseCase: GetWorkflowUseCase,
    private preferencesRepository: PreferencesRepository,
    private upsertWorkflowUseCase: UpsertWorkflowUseCase,
    private layoutSyncToEnvironmentUseCase: LayoutSyncToEnvironmentUseCase,
    private syncAgentToEnvironment: SyncAgentToEnvironment,
    private syncStepResolverToEnvironmentUsecase: SyncStepResolverToEnvironmentUsecase,
    private featureFlagsService: FeatureFlagsService,
    private moduleRef: ModuleRef,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private environmentRepository: EnvironmentRepository,
    private resolveAgentInboundAddresses: ResolveAgentInboundAddresses,
    private auditLogService: AuditLogService,
    @Optional()
    private sendWebhookMessage?: SendWebhookMessage
  ) {}

  /**
   * One publish: the workflow, layouts and step resolvers it saves in the target environment record nothing on
   * their own. It records whatever reached the target, even when a later part of the publish fails: once the
   * workflow is saved there, or, when it failed before that, the layouts and agent already copied for it.
   */
  @InstrumentUsecase()
  async execute(command: SyncToEnvironmentCommand, parts?: WorkflowPartsListener): Promise<WorkflowResponseDto> {
    const audit = await this.auditLogService.forOrganization(command.user.organizationId);
    const progress: PublishProgress = {};

    try {
      return await runWithoutAuditRecording(() => this.publish(command, progress, parts));
    } finally {
      await this.recordPublish(audit, command, progress);
    }
  }

  private async recordPublish(
    audit: AuditScope,
    command: SyncToEnvironmentCommand,
    progress: PublishProgress
  ): Promise<void> {
    const workflow = progress.published ?? progress.source;
    const copiedOnlyItsParts = !progress.published && Boolean(progress.layouts?.length || progress.agent);

    if (!workflow || !(progress.published || copiedOnlyItsParts)) {
      return;
    }

    await audit.record(async () => {
      const source = await this.environmentRepository.findOne(
        { _id: command.user.environmentId, _organizationId: command.user.organizationId },
        'name'
      );
      const details: PublishDetails = {
        fromEnvironment: { id: command.user.environmentId, ...(source?.name ? { name: source.name } : {}) },
      };

      if (copiedOnlyItsParts) {
        details.failed = true;

        if (progress.layouts?.length) {
          details.layouts = progress.layouts;
        }

        if (progress.agent) {
          details.agent = progress.agent;
        }
      }

      return {
        action: AuditActionEnum.WORKFLOW_PUBLISHED,
        environmentId: command.targetEnvironmentId,
        resource: workflowResource(workflow),
        details,
      };
    });
  }

  private async publish(
    command: SyncToEnvironmentCommand,
    progress: PublishProgress,
    parts?: WorkflowPartsListener
  ): Promise<WorkflowResponseDto> {
    if (command.user.environmentId === command.targetEnvironmentId) {
      throw new BadRequestException('Cannot sync workflow to the same environment');
    }

    await this.validateTargetEnvironment(command.targetEnvironmentId, command.user.organizationId);

    const sourceWorkflow = await this.getWorkflowUseCase.execute(
      GetWorkflowCommand.create({
        user: command.user,
        workflowIdOrInternalId: command.workflowIdOrInternalId,
      })
    );

    if (!this.isSyncable(sourceWorkflow)) {
      throw new WorkflowNotSyncableException(sourceWorkflow);
    }

    progress.source = sourceWorkflow;

    const preferencesToClone = await this.getWorkflowPreferences(
      sourceWorkflow._id,
      command.user.environmentId,
      command.session
    );
    const externalId = sourceWorkflow.workflowId;
    const targetWorkflow = await this.findWorkflowInTargetEnvironment(command, externalId);
    const workflowDto = await this.buildRequestDto(sourceWorkflow, preferencesToClone, targetWorkflow);

    // Steps sharing a layout must sync it once: concurrent syncs of the same layout race on create.
    const layoutIds = new Set<string>();
    for (const step of workflowDto.steps) {
      if (step.type === StepTypeEnum.EMAIL && step.controlValues?.layoutId) {
        layoutIds.add(step.controlValues.layoutId as string);
      }
    }
    const layoutsToSync = [...layoutIds];
    const agentIdentifier = workflowDto.agent?.identifier;

    if (layoutsToSync.length > 0 || agentIdentifier) {
      await parts?.beforeCopying({ layouts: layoutsToSync, agent: agentIdentifier });
    }

    // A layout counts as copied once it's saved in the target, even when a later step of its copy fails: it changed the
    // target either way. Every copy finishes before a failure moves on, so the publish records each saved layout.
    const savedLayouts = new Set<string>();
    try {
      await copyEach(
        layoutsToSync,
        (layoutId, saved) =>
          this.layoutSyncToEnvironmentUseCase.execute(
            LayoutSyncToEnvironmentCommand.create({
              user: command.user,
              layoutIdOrInternalId: layoutId,
              targetEnvironmentId: command.targetEnvironmentId,
            }),
            saved
          ),
        (layoutId) => {
          savedLayouts.add(layoutId);
          parts?.copied({ layouts: [layoutId] });
        }
      );
    } finally {
      progress.layouts = layoutsToSync.filter((layoutId) => savedLayouts.has(layoutId));
    }

    const layoutsTranslationGroupsPromises = layoutsToSync.map((layoutId) =>
      this.publishTranslationGroup(layoutId, LocalizationResourceEnum.LAYOUT, command)
    );
    await Promise.all(layoutsTranslationGroupsPromises);

    if (workflowDto.agent?.identifier) {
      const agent = workflowDto.agent.identifier;

      await this.syncAgentToEnvironment.execute(
        SyncAgentToEnvironmentCommand.create({
          agentIdentifier: agent,
          environmentId: command.user.environmentId,
          targetEnvironmentId: command.targetEnvironmentId,
          organizationId: command.user.organizationId,
          userId: command.user._id,
        }),
        // The agent counts as copied once it's saved in the target, even when linking its integrations fails after.
        () => {
          progress.agent = agent;
          parts?.copied({ layouts: [], agent });
        }
      );

      await this.resolveAgentInboundAddresses.validateWorkflowAgentConfig({
        agent: workflowDto.agent,
        environmentId: command.targetEnvironmentId,
        organizationId: command.user.organizationId,
      });
    }

    const upsertedWorkflow = await this.upsertWorkflowUseCase.execute(
      UpsertWorkflowCommand.create({
        preserveWorkflowId: true,
        user: { ...command.user, environmentId: command.targetEnvironmentId },
        workflowIdOrInternalId: targetWorkflow?._id,
        workflowDto,
        session: command.session,
      })
    );

    // The workflow is in the target now: the publish records it, whatever happens below.
    progress.published = upsertedWorkflow;

    await this.syncStepResolver(command, sourceWorkflow, upsertedWorkflow);

    await this.publishTranslationGroup(sourceWorkflow.workflowId, LocalizationResourceEnum.WORKFLOW, command);

    // Update the source workflow with publish information
    await this.notificationTemplateRepository.updatePublishFields(
      sourceWorkflow._id,
      command.user.environmentId,
      command.user._id,
      command.session
    );

    if (this.sendWebhookMessage) {
      await this.sendWebhookMessage.execute({
        eventType: WebhookEventEnum.WORKFLOW_PUBLISHED,
        objectType: WebhookObjectTypeEnum.WORKFLOW,
        payload: {
          // biome-ignore lint/plugin: webhook payloads carry the workflow DTO as a loose JSON object
          object: upsertedWorkflow as unknown as Record<string, unknown>,
          // biome-ignore lint/plugin: webhook payloads carry the workflow DTO as a loose JSON object
          previousObject: sourceWorkflow as unknown as Record<string, unknown>,
        },
        organizationId: command.user.organizationId,
        environmentId: command.user.environmentId,
      });
    }

    return upsertedWorkflow;
  }

  private async validateTargetEnvironment(targetEnvironmentId: string, organizationId: string): Promise<void> {
    if (!BaseRepository.isInternalId(targetEnvironmentId)) {
      throw new NotFoundException(`Environment ${targetEnvironmentId} not found`);
    }

    const environment = await this.environmentRepository.findByIdAndOrganization(targetEnvironmentId, organizationId);

    if (!environment) {
      throw new NotFoundException(`Environment ${targetEnvironmentId} not found`);
    }
  }

  @Instrument()
  private async syncStepResolver(
    command: SyncToEnvironmentCommand,
    sourceWorkflow: WorkflowResponseDto,
    upsertedWorkflow: WorkflowResponseDto
  ): Promise<void> {
    const isEnabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_STEP_RESOLVER_ENABLED,
      defaultValue: false,
      organization: { _id: command.user.organizationId },
    });

    if (!isEnabled) return;

    await this.syncStepResolverToEnvironmentUsecase.execute(
      SyncStepResolverToEnvironmentCommand.create({
        user: command.user,
        targetEnvironmentId: command.targetEnvironmentId,
        session: command.session,
        sourceSteps: sourceWorkflow.steps.map((step) => ({
          stepId: step.stepId,
          stepType: step.type,
          stepResolverHash: step.stepResolverHash,
          controlSchema: (step.controls?.dataSchema as Record<string, unknown>) ?? null,
        })),
        targetSteps: upsertedWorkflow.steps.map((step) => ({
          stepId: step.stepId,
          stepResolverHash: step.stepResolverHash,
          templateId: step._id,
        })),
      })
    );
  }

  private async publishTranslationGroup(
    resourceId: string,
    resourceType: LocalizationResourceEnum,
    command: SyncToEnvironmentCommand
  ): Promise<void> {
    const isEnterprise = process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true';
    const isSelfHosted = process.env.IS_SELF_HOSTED === 'true';

    if (!isEnterprise || isSelfHosted) {
      return;
    }

    const publishTranslationGroup = this.moduleRef.get(require('@novu/ee-translation')?.PublishTranslationGroup, {
      strict: false,
    });

    const { user, targetEnvironmentId } = command;

    await publishTranslationGroup.execute({
      user,
      resourceId,
      resourceType,
      sourceEnvironmentId: user.environmentId,
      targetEnvironmentId,
    });
  }

  private isSyncable(workflow: WorkflowResponseDto): boolean {
    return SYNCABLE_WORKFLOW_ORIGINS.includes(workflow.origin);
  }

  private async buildRequestDto(
    sourceWorkflow: WorkflowResponseDto,
    preferencesToClone: PreferencesEntity[],
    targetWorkflow?: WorkflowResponseDto
  ): Promise<UpsertWorkflowDataCommand> {
    if (targetWorkflow) {
      return await this.mapWorkflowToUpdateWorkflowDto(sourceWorkflow, targetWorkflow, preferencesToClone);
    }

    return await this.mapWorkflowToCreateWorkflowDto(sourceWorkflow, preferencesToClone);
  }

  @Instrument()
  private async findWorkflowInTargetEnvironment(
    command: SyncToEnvironmentCommand,
    externalId: string
  ): Promise<WorkflowResponseDto | undefined> {
    try {
      return await this.getWorkflowUseCase.execute(
        GetWorkflowCommand.create({
          user: { ...command.user, environmentId: command.targetEnvironmentId },
          workflowIdOrInternalId: externalId,
        })
      );
    } catch (error) {
      return undefined;
    }
  }

  private async mapWorkflowToCreateWorkflowDto(
    sourceWorkflow: WorkflowResponseDto,
    preferences: PreferencesEntity[]
  ): Promise<UpsertWorkflowDataCommand> {
    return {
      workflowId: sourceWorkflow.workflowId,
      payloadSchema: sourceWorkflow.payloadSchema || null,
      validatePayload: sourceWorkflow.validatePayload,
      isTranslationEnabled: sourceWorkflow.isTranslationEnabled,
      origin: ResourceOriginEnum.NOVU_CLOUD,
      name: sourceWorkflow.name,
      active: sourceWorkflow.active,
      tags: sourceWorkflow.tags,
      description: sourceWorkflow.description,
      __source: WorkflowCreationSourceEnum.DASHBOARD,
      severity: sourceWorkflow.severity,
      agent: sourceWorkflow.agent ?? null,
      steps: await this.mapStepsToCreateOrUpdateDto(sourceWorkflow.steps),
      preferences: this.mapPreferences(preferences),
    };
  }

  private async mapWorkflowToUpdateWorkflowDto(
    sourceWorkflow: WorkflowResponseDto,
    existingTargetEnvWorkflow: WorkflowResponseDto | undefined,
    preferencesToClone: PreferencesEntity[]
  ): Promise<UpsertWorkflowDataCommand> {
    return {
      origin: ResourceOriginEnum.NOVU_CLOUD,
      payloadSchema: sourceWorkflow.payloadSchema || null,
      validatePayload: sourceWorkflow.validatePayload,
      workflowId: sourceWorkflow.workflowId,
      isTranslationEnabled: sourceWorkflow.isTranslationEnabled,
      name: sourceWorkflow.name,
      active: sourceWorkflow.active,
      tags: sourceWorkflow.tags,
      description: sourceWorkflow.description,
      severity: sourceWorkflow.severity,
      agent: sourceWorkflow.agent ?? null,
      steps: await this.mapStepsToCreateOrUpdateDto(sourceWorkflow.steps, existingTargetEnvWorkflow?.steps),
      preferences: this.mapPreferences(preferencesToClone),
    };
  }

  private async mapStepsToCreateOrUpdateDto(
    sourceSteps: StepResponseDto[],
    targetEnvSteps?: StepResponseDto[]
  ): Promise<UpsertStepDataCommand[]> {
    return sourceSteps.map((sourceStep) => {
      // if we find matching step in target environment, we are updating
      const targetStepInternalId = targetEnvSteps?.find((targetStep) => targetStep.stepId === sourceStep.stepId)?._id;

      return this.buildStepCreateOrUpdateDto(sourceStep, targetStepInternalId);
    });
  }

  private buildStepCreateOrUpdateDto(
    sourceStep: StepResponseDto,
    targetStepInternalId?: string
  ): UpsertStepDataCommand {
    return {
      ...(targetStepInternalId && { _id: targetStepInternalId }),
      stepId: sourceStep.stepId,
      name: sourceStep.name ?? '',
      type: sourceStep.type,
      controlValues: sourceStep.controls?.values ?? {},
      providerOverrides: sourceStep.providerOverrides ?? null,
      integrationOverrides: sourceStep.integrationOverrides ?? null,
    };
  }

  private mapPreferences(preferences: PreferencesEntity[]): {
    user: WorkflowPreferencesDto | null;
    workflow: WorkflowPreferencesDto | null;
  } {
    // we can typecast the preferences to WorkflowPreferences because user and workflow preferences are always full set
    return {
      user: preferences.find((pref) => pref.type === PreferencesTypeEnum.USER_WORKFLOW)
        ?.preferences as WorkflowPreferencesDto | null,
      workflow: preferences.find((pref) => pref.type === PreferencesTypeEnum.WORKFLOW_RESOURCE)
        ?.preferences as WorkflowPreferencesDto | null,
    };
  }

  private async getWorkflowPreferences(
    workflowId: string,
    environmentId: string,
    session?: ClientSession | null
  ): Promise<PreferencesEntity[]> {
    return await this.preferencesRepository.find(
      {
        _templateId: workflowId,
        _environmentId: environmentId,
        type: {
          $in: [PreferencesTypeEnum.WORKFLOW_RESOURCE, PreferencesTypeEnum.USER_WORKFLOW],
        },
      },
      '',
      { session }
    );
  }
}
