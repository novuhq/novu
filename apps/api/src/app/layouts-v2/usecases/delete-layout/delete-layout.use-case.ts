import { ConflictException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  AnalyticsService,
  AuditLogService,
  GetLayoutCommand,
  GetLayoutUseCase,
  LayoutResponseDto,
  PinoLogger,
  runWithoutAuditRecording,
} from '@novu/application-generic';
import { ControlValuesRepository, LayoutRepository, LocalizationResourceEnum } from '@novu/dal';
import { AuditActionEnum, ControlValuesLevelEnum } from '@novu/shared';
import { layoutResource } from '../../../layouts-v1/usecases/layout-audit';
import { DeleteLayoutCommand } from './delete-layout.command';

@Injectable()
export class DeleteLayoutUseCase {
  constructor(
    private getLayoutUseCase: GetLayoutUseCase,
    private layoutRepository: LayoutRepository,
    private controlValuesRepository: ControlValuesRepository,
    private analyticsService: AnalyticsService,
    private moduleRef: ModuleRef,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: DeleteLayoutCommand): Promise<void> {
    const { environmentId, organizationId, userId } = command;
    const layout = await this.getLayoutUseCase.execute(
      GetLayoutCommand.create({
        layoutIdOrInternalId: command.layoutIdOrInternalId,
        environmentId,
        organizationId,
        userId,
        skipAdditionalFields: true,
      })
    );

    if (layout.isDefault) {
      throw new ConflictException(
        `Layout with id ${command.layoutIdOrInternalId} is being used as a default layout, it can not be deleted`
      );
    }

    const removedFromSteps = await this.removeLayoutReferencesFromStepControls({
      // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
      layoutId: layout.layoutId!,
      environmentId,
      organizationId,
    });

    // Its translations go with it: one deleted layout.
    await runWithoutAuditRecording(() => this.deleteTranslationGroup(layout, command));

    // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
    await this.layoutRepository.deleteLayout(layout._id!, environmentId, organizationId);

    // The steps that used it lose it with it: counted here rather than recorded as changes of their own.
    await this.auditLogService.record(organizationId, () => ({
      action: AuditActionEnum.LAYOUT_DELETED,
      environmentId,
      resource: layoutResource(layout),
      ...(removedFromSteps > 0 ? { details: { removedFromSteps } } : {}),
    }));

    await this.controlValuesRepository.delete({
      _environmentId: environmentId,
      _organizationId: organizationId,
      // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
      _layoutId: layout._id!,
      level: ControlValuesLevelEnum.LAYOUT_CONTROLS,
    });

    this.analyticsService.track('Delete layout - [Layouts]', userId, {
      _organizationId: organizationId,
      _environmentId: environmentId,
      // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
      layoutId: layout._id!,
    });
  }

  private async removeLayoutReferencesFromStepControls({
    layoutId,
    environmentId,
    organizationId,
  }: {
    layoutId: string;
    environmentId: string;
    organizationId: string;
  }): Promise<number> {
    const { modified } = await this.controlValuesRepository.update(
      {
        level: ControlValuesLevelEnum.STEP_CONTROLS,
        _environmentId: environmentId,
        _organizationId: organizationId,
        'controls.layoutId': layoutId,
      },
      { $unset: { 'controls.layoutId': '' } }
    );

    return modified;
  }

  private async deleteTranslationGroup(layout: LayoutResponseDto, command: DeleteLayoutCommand) {
    const isEnterprise = process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true';
    const isSelfHosted = process.env.IS_SELF_HOSTED === 'true';

    if (!isEnterprise || isSelfHosted) {
      return;
    }

    try {
      const deleteTranslationGroupUseCase = this.moduleRef.get(
        require('@novu/ee-translation')?.DeleteTranslationGroup,
        {
          strict: false,
        }
      );

      await deleteTranslationGroupUseCase.execute({
        resourceId: layout.layoutId,
        resourceType: LocalizationResourceEnum.LAYOUT,
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        userId: command.userId,
      });
    } catch (error) {
      this.logger.error(`Failed to delete translations for layout`, {
        layoutId: layout.layoutId,
        organizationId: command.organizationId,
        error: error instanceof Error ? error.message : String(error),
      });

      // translation group might not be present, so we can ignore the error
    }
  }
}
