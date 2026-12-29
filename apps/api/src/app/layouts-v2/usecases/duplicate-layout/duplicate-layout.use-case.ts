import { Injectable } from '@nestjs/common';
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
import { ControlValuesRepository, LocalizationResourceEnum } from '@novu/dal';
import { AuditActionEnum, ControlValuesLevelEnum } from '@novu/shared';
import { layoutResource } from '../../../layouts-v1/usecases/layout-audit';
import { UpsertLayout, UpsertLayoutCommand } from '../upsert-layout';
import { DuplicateLayoutCommand } from './duplicate-layout.command';

@Injectable()
export class DuplicateLayoutUseCase {
  constructor(
    private getLayoutUseCase: GetLayoutUseCase,
    private upsertLayoutUseCase: UpsertLayout,
    private controlValuesRepository: ControlValuesRepository,
    private analyticsService: AnalyticsService,
    private moduleRef: ModuleRef,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: DuplicateLayoutCommand): Promise<LayoutResponseDto> {
    const originalLayout = await this.getLayoutUseCase.execute(
      GetLayoutCommand.create({
        layoutIdOrInternalId: command.layoutIdOrInternalId,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        userId: command.userId,
        skipAdditionalFields: true,
      })
    );

    const originalControlValues = await this.controlValuesRepository.findOne({
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
      _layoutId: originalLayout._id!,
      level: ControlValuesLevelEnum.LAYOUT_CONTROLS,
    });

    // A duplicate is one action: the new layout and its translations record nothing on their own.
    const duplicatedLayout = await runWithoutAuditRecording(() =>
      this.upsertLayoutUseCase.execute(
        UpsertLayoutCommand.create({
          layoutDto: {
            name: command.overrides.name,
            layoutId: command.overrides.layoutId,
            isTranslationEnabled: command.overrides.isTranslationEnabled,
            controlValues: originalControlValues?.controls ?? null,
          },
          environmentId: command.environmentId,
          organizationId: command.organizationId,
          userId: command.userId,
        })
      )
    );

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.LAYOUT_DUPLICATED,
      environmentId: command.environmentId,
      resource: layoutResource(duplicatedLayout),
      details: { duplicatedFrom: { id: originalLayout._id, name: originalLayout.name } },
    }));

    this.analyticsService.track('Duplicate layout - [Layouts]', command.userId, {
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
      // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
      originalLayoutId: originalLayout._id!,
      duplicatedLayoutId: duplicatedLayout._id,
    });

    if (duplicatedLayout.isTranslationEnabled) {
      await runWithoutAuditRecording(() =>
        this.duplicateTranslationsForLayout({
          sourceResourceId: originalLayout.layoutId,
          targetResourceId: duplicatedLayout.layoutId,
          command,
        })
      );
    }

    return duplicatedLayout;
  }

  private async duplicateTranslationsForLayout({
    sourceResourceId,
    targetResourceId,
    command,
  }: {
    sourceResourceId: string;
    targetResourceId: string;
    command: DuplicateLayoutCommand;
  }) {
    const isEnterprise = process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true';
    const isSelfHosted = process.env.IS_SELF_HOSTED === 'true';

    if (!isEnterprise || isSelfHosted) {
      return;
    }

    try {
      const duplicateLocales = this.moduleRef.get(require('@novu/ee-translation')?.DuplicateLocales, {
        strict: false,
      });

      await duplicateLocales.execute({
        sourceResourceId,
        sourceResourceType: LocalizationResourceEnum.LAYOUT,
        targetResourceId,
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        userId: command.userId,
      });
    } catch (error) {
      this.logger.error(`Failed to duplicate translations for layout`, {
        sourceResourceId,
        targetResourceId,
        organizationId: command.organizationId,
        error: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  }
}
