import { Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  AuditLogService,
  type AuditScopedReport,
  BuildStepIssuesUsecase,
  computeWorkflowStatus,
  GetWorkflowUseCase,
  GetWorkflowWithPreferencesUseCase,
  Instrument,
  InstrumentUsecase,
  PinoLogger,
  ResourceValidatorService,
  resolveStepControlSchemas,
  SendWebhookMessage,
  WorkflowResponseDto,
  WorkflowWithPreferencesResponseDto,
  workflowEntityAuditView,
  workflowResource,
  workflowStatusReport,
  workflowUpdatedReport,
} from '@novu/application-generic';
import { LocalizationResourceEnum, NotificationTemplateEntity, NotificationTemplateRepository } from '@novu/dal';
import { UserSessionData, WebhookEventEnum, WebhookObjectTypeEnum } from '@novu/shared';
import { MANAGE_TRANSLATIONS } from '../../../shared/constants';
import { PatchWorkflowCommand } from './patch-workflow.command';

@Injectable()
export class PatchWorkflowUsecase {
  constructor(
    private getWorkflowWithPreferencesUseCase: GetWorkflowWithPreferencesUseCase,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private getWorkflowUseCase: GetWorkflowUseCase,
    private buildStepIssuesUsecase: BuildStepIssuesUsecase,
    private moduleRef: ModuleRef,
    private logger: PinoLogger,
    private sendWebhookMessage: SendWebhookMessage,
    private resourceValidatorService: ResourceValidatorService,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute(command: PatchWorkflowCommand): Promise<WorkflowResponseDto> {
    const persistedWorkflow = await this.fetchWorkflow(command);

    if (command.active === true && !persistedWorkflow.active) {
      await this.resourceValidatorService.validateActiveWorkflowLimit(
        command.user.environmentId,
        persistedWorkflow._id
      );
    }

    const transientWorkflow = this.patchWorkflowFields(persistedWorkflow, command);

    const hasPayloadSchemaChanged = this.hasPayloadSchemaChanged(persistedWorkflow, command);

    if (hasPayloadSchemaChanged) {
      await this.recalculateStepIssues(transientWorkflow, command.user);
    }

    const translationCreated =
      command.isTranslationEnabled !== undefined
        ? await this.toggleV2TranslationsForWorkflow(persistedWorkflow.triggers[0].identifier, command)
        : undefined;

    transientWorkflow.status = computeWorkflowStatus(transientWorkflow.active ?? false, transientWorkflow.steps);

    await this.persistWorkflow(transientWorkflow, command.user);

    // What the patch changed and, apart from that, whether it turned the workflow on or off, then the translation it
    // created by turning translations on.
    const audit = await this.auditLogService.forOrganization(command.user.organizationId);
    const { environmentId } = command.user;
    await audit.record(() =>
      workflowUpdatedReport(
        environmentId,
        workflowResource(transientWorkflow),
        workflowEntityAuditView(persistedWorkflow),
        workflowEntityAuditView(transientWorkflow)
      )
    );
    await audit.record(() =>
      workflowStatusReport(
        environmentId,
        workflowResource(transientWorkflow),
        persistedWorkflow.active,
        transientWorkflow.active
      )
    );
    await audit.record(() => translationCreated);

    const updatedWorkflow = await this.getWorkflowUseCase.execute({
      workflowIdOrInternalId: command.workflowIdOrInternalId,
      user: command.user,
      // Read-after-write: must reflect the preferences we just persisted.
      skipPreferencesCache: true,
    });

    await this.sendWebhookMessage.execute({
      eventType: WebhookEventEnum.WORKFLOW_UPDATED,
      objectType: WebhookObjectTypeEnum.WORKFLOW,
      payload: {
        // biome-ignore lint/plugin: webhook payloads carry the workflow DTO as a loose JSON object
        object: updatedWorkflow as unknown as Record<string, unknown>,
        // biome-ignore lint/plugin: webhook payloads carry the workflow DTO as a loose JSON object
        previousObject: persistedWorkflow as unknown as Record<string, unknown>,
      },
      organizationId: command.user.organizationId,
      environmentId: command.user.environmentId,
    });

    return updatedWorkflow;
  }

  private hasPayloadSchemaChanged(
    persistedWorkflow: NotificationTemplateEntity,
    command: PatchWorkflowCommand
  ): boolean {
    return (
      command.payloadSchema !== undefined &&
      command.payloadSchema !== null &&
      JSON.stringify(persistedWorkflow.payloadSchema) !== JSON.stringify(command.payloadSchema)
    );
  }

  @Instrument()
  private async recalculateStepIssues(
    workflow: NotificationTemplateEntity,
    userSessionData: UserSessionData
  ): Promise<void> {
    for (const step of workflow.steps) {
      if (!step._templateId || !step.template?.type) continue;

      const controlSchemas = resolveStepControlSchemas({
        stepType: step.template.type,
        // biome-ignore lint/style/noNonNullAssertion: a persisted workflow has an origin before its step issues are rebuilt
        workflowOrigin: workflow.origin!,
        existingControls: step.template?.controls,
        stepResolverHash: step.template?.stepResolverHash,
      });

      const stepIssues = await this.buildStepIssuesUsecase.execute({
        // biome-ignore lint/style/noNonNullAssertion: a persisted workflow has an origin before its step issues are rebuilt
        workflowOrigin: workflow.origin!,
        user: userSessionData,
        stepInternalId: step._templateId,
        workflow,
        controlSchema: controlSchemas.schema,
        stepType: step.template.type,
      });

      step.issues = stepIssues;
    }
  }

  private patchWorkflowFields(
    persistedWorkflow: NotificationTemplateEntity,
    command: PatchWorkflowCommand
  ): NotificationTemplateEntity {
    const transientWorkflow = { ...persistedWorkflow };
    if (command.active !== undefined && command.active !== null) {
      transientWorkflow.active = command.active;
    }

    if (command.payloadSchema !== undefined && command.payloadSchema !== null) {
      transientWorkflow.payloadSchema = command.payloadSchema;
    }

    if (command.validatePayload !== undefined && command.validatePayload !== null) {
      transientWorkflow.validatePayload = command.validatePayload;
    }

    if (command.name !== undefined && command.name !== null) {
      transientWorkflow.name = command.name;
    }

    if (command.description !== undefined && command.description !== null) {
      transientWorkflow.description = command.description;
    }

    if (command.tags !== undefined && command.tags !== null) {
      transientWorkflow.tags = command.tags;
    }

    return transientWorkflow;
  }

  private async persistWorkflow(workflowWithIssues: NotificationTemplateEntity, userSessionData: UserSessionData) {
    await this.notificationTemplateRepository.update(
      {
        _id: workflowWithIssues._id,
        _environmentId: userSessionData.environmentId,
      },
      {
        ...workflowWithIssues,
        _updatedBy: userSessionData._id,
      }
    );
  }

  private async fetchWorkflow(command: PatchWorkflowCommand): Promise<WorkflowWithPreferencesResponseDto> {
    return await this.getWorkflowWithPreferencesUseCase.execute({
      workflowIdOrInternalId: command.workflowIdOrInternalId,
      environmentId: command.user.environmentId,
      organizationId: command.user.organizationId,
      session: command.session,
    });
  }

  /** Returns the report of the default locale's translation when turning translations on created it. */
  private async toggleV2TranslationsForWorkflow(
    workflowIdentifier: string,
    command: PatchWorkflowCommand
  ): Promise<AuditScopedReport | undefined> {
    const isEnterprise = process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true';
    const isSelfHosted = process.env.IS_SELF_HOSTED === 'true';

    if (!isEnterprise || isSelfHosted) {
      return undefined;
    }

    try {
      const manageTranslations = this.moduleRef.get(MANAGE_TRANSLATIONS, {
        strict: false,
      });

      return await manageTranslations.execute({
        enabled: command.isTranslationEnabled,
        resourceId: workflowIdentifier,
        resourceType: LocalizationResourceEnum.WORKFLOW,
        organizationId: command.user.organizationId,
        environmentId: command.user.environmentId,
        userId: command.user._id,
        session: command.session,
      });
    } catch (error) {
      this.logger.error(
        `Failed to ${command.isTranslationEnabled ? 'enable' : 'disable'} V2 translations for workflow`,
        {
          workflowIdentifier,
          enabled: command.isTranslationEnabled,
          organizationId: command.user.organizationId,
          error: error instanceof Error ? error.message : String(error),
        }
      );

      throw error;
    }
  }
}
