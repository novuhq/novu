import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import {
  AnalyticsService,
  AuditLogService,
  type AuditScope,
  type AuditScopedReport,
  GetLayoutCommand,
  GetLayoutCommandV0,
  GetLayoutUseCase,
  GetLayoutUseCaseV0,
  InstrumentUsecase,
  isStringifiedMailyJSONContent,
  LayoutDtoV0,
  LayoutResponseDto,
  layoutControlSchema,
  PinoLogger,
  runWithoutAuditRecording,
  UpsertControlValuesCommand,
  UpsertControlValuesUseCase,
} from '@novu/application-generic';
import { ControlValuesRepository, LayoutRepository, LocalizationResourceEnum } from '@novu/dal';
import {
  AuditActionEnum,
  ControlValuesLevelEnum,
  LayoutControlValuesDto,
  ResourceOriginEnum,
  ResourceTypeEnum,
  slugify,
} from '@novu/shared';
import {
  CreateLayoutCommand,
  CreateLayoutUseCase,
  UpdateLayoutCommand,
  UpdateLayoutUseCase,
} from '../../../layouts-v1/usecases';
import { layoutAuditView, layoutResource } from '../../../layouts-v1/usecases/layout-audit';
import { MANAGE_TRANSLATIONS } from '../../../shared/constants';
import { BuildLayoutIssuesCommand } from '../build-layout-issues/build-layout-issues.command';
import { BuildLayoutIssuesUsecase } from '../build-layout-issues/build-layout-issues.usecase';
import { UpsertLayoutCommand } from './upsert-layout.command';

@Injectable()
export class UpsertLayout {
  constructor(
    private getLayoutUseCaseV0: GetLayoutUseCaseV0,
    private createLayoutUseCaseV0: CreateLayoutUseCase,
    private updateLayoutUseCaseV0: UpdateLayoutUseCase,
    private controlValuesRepository: ControlValuesRepository,
    private upsertControlValuesUseCase: UpsertControlValuesUseCase,
    private layoutRepository: LayoutRepository,
    private analyticsService: AnalyticsService,
    private buildLayoutIssuesUsecase: BuildLayoutIssuesUsecase,
    private getLayoutUseCase: GetLayoutUseCase,
    private moduleRef: ModuleRef,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  /**
   * Saves the layout, then its translations and control values. `whenSaved` hears once the layout itself is saved,
   * before those, which can still fail after: a caller that records what was saved counts the layout either way.
   */
  @InstrumentUsecase()
  async execute(command: UpsertLayoutCommand, whenSaved?: () => void): Promise<LayoutResponseDto> {
    // Read only for the audit event: while audit logs are on, and not where nothing is recorded, such as a publish
    // copying layouts.
    const audit = await this.auditLogService.forOrganization(command.organizationId);
    const layoutBefore = command.layoutIdOrInternalId ? await audit.read(() => this.findLayoutBefore(command)) : null;

    /*
     * One save of the editor: the older layout code and the control values it goes through record nothing on their
     * own. It records once the layout is saved, even when its translations, control values or the read after them
     * fail; then the translation it created by turning translations on.
     */
    const saved: { identifier?: string; translationCreated?: AuditScopedReport; layout?: LayoutResponseDto } = {};

    try {
      saved.layout = await runWithoutAuditRecording(() =>
        this.upsert(
          command,
          (identifier) => {
            saved.identifier = identifier;
            whenSaved?.();
          },
          (report) => {
            saved.translationCreated = report;
          }
        )
      );

      return saved.layout;
    } finally {
      if (saved.identifier) {
        await this.recordSave(audit, command, layoutBefore, saved.identifier, saved.layout);
        await audit.record(() => saved.translationCreated);
      }
    }
  }

  /** One save of the editor. When the work after the save failed, the layout is read again, only while recording. */
  private async recordSave(
    audit: AuditScope,
    command: UpsertLayoutCommand,
    layoutBefore: LayoutResponseDto | null | undefined,
    identifier: string,
    layoutAfter: LayoutResponseDto | undefined
  ): Promise<void> {
    const layout =
      layoutAfter ??
      (await audit.read(() =>
        this.getLayoutUseCase.execute(
          GetLayoutCommand.create({
            layoutIdOrInternalId: identifier,
            environmentId: command.environmentId,
            organizationId: command.organizationId,
            userId: command.userId,
          })
        )
      ));

    if (!layout) {
      return;
    }

    await audit.record(() => ({
      action: layoutBefore ? AuditActionEnum.LAYOUT_UPDATED : AuditActionEnum.LAYOUT_CREATED,
      environmentId: command.environmentId,
      resource: layoutResource(layout),
      ...(layoutBefore ? { before: layoutAuditView(layoutBefore), after: layoutAuditView(layout) } : {}),
    }));
  }

  /** The layout as the editor last saved it, to compare the save with; `null` when there is none to update. */
  private async findLayoutBefore(command: UpsertLayoutCommand): Promise<LayoutResponseDto | null> {
    try {
      return await this.getLayoutUseCase.execute(
        GetLayoutCommand.create({
          layoutIdOrInternalId: command.layoutIdOrInternalId as string,
          environmentId: command.environmentId,
          organizationId: command.organizationId,
          userId: command.userId,
        })
      );
    } catch (error) {
      // Only a layout that isn't there yet makes this save a create; any other failure skips the event.
      if (error instanceof NotFoundException) {
        return null;
      }

      throw error;
    }
  }

  private async upsert(
    command: UpsertLayoutCommand,
    onSaved: (identifier: string) => void,
    onTranslationCreated: (report: AuditScopedReport) => void
  ): Promise<LayoutResponseDto> {
    const { controlValues } = command.layoutDto;

    await this.validateLayout({
      command,
      controlValues,
    });

    const existingLayout = command.layoutIdOrInternalId
      ? await this.getLayoutUseCaseV0.execute(
          GetLayoutCommandV0.create({
            layoutIdOrInternalId: command.layoutIdOrInternalId,
            environmentId: command.environmentId,
            organizationId: command.organizationId,
            type: ResourceTypeEnum.BRIDGE,
            origin: ResourceOriginEnum.NOVU_CLOUD,
          })
        )
      : null;

    let upsertedLayout: LayoutDtoV0;
    if (existingLayout) {
      this.mixpanelTrack(command, 'Layout Update - [Layouts]');

      upsertedLayout = await this.updateLayoutUseCaseV0.execute(
        UpdateLayoutCommand.create({
          environmentId: command.environmentId,
          organizationId: command.organizationId,
          userId: command.userId,
          // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
          layoutId: existingLayout._id!,
          name: command.layoutDto.name,
          type: existingLayout.type ?? ResourceTypeEnum.BRIDGE,
          origin: existingLayout.origin ?? ResourceOriginEnum.NOVU_CLOUD,
        })
      );
    } else {
      this.mixpanelTrack(command, 'Layout Create - [Layouts]');

      const defaultLayout = await this.layoutRepository.findOne({
        _organizationId: command.organizationId,
        _environmentId: command.environmentId,
        type: ResourceTypeEnum.BRIDGE,
        origin: ResourceOriginEnum.NOVU_CLOUD,
        isDefault: true,
      });

      upsertedLayout = await this.createLayoutUseCaseV0.execute(
        CreateLayoutCommand.create({
          environmentId: command.environmentId,
          organizationId: command.organizationId,
          userId: command.userId,
          name: command.layoutDto.name,
          identifier: command.layoutDto.layoutId || slugify(command.layoutDto.name),
          type: ResourceTypeEnum.BRIDGE,
          origin: ResourceOriginEnum.NOVU_CLOUD,
          isDefault: !defaultLayout,
        })
      );
    }

    // The layout is saved now: it records, whatever happens below.
    onSaved(upsertedLayout.identifier);

    const translationCreated = await this.toggleTranslationsForLayout(command, upsertedLayout);

    if (translationCreated) {
      onTranslationCreated(translationCreated);
    }

    // biome-ignore lint/style/noNonNullAssertion: existing layout id assertion is outside this change
    await this.upsertControlValues(command, upsertedLayout._id!);

    return await this.getLayoutUseCase.execute(
      GetLayoutCommand.create({
        layoutIdOrInternalId: upsertedLayout.identifier,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        userId: command.userId,
      })
    );
  }

  private async validateLayout({
    command,
    controlValues,
  }: {
    command: UpsertLayoutCommand;
    controlValues?: LayoutControlValuesDto | null;
  }) {
    if (!controlValues) {
      return;
    }

    if (controlValues.email) {
      const { body: content, editorType } = controlValues.email;
      const isMailyContent = isStringifiedMailyJSONContent(content);
      const isHtmlContent =
        content.includes('<html') &&
        content.includes('</html>') &&
        content.includes('<body') &&
        content.includes('</body>');

      if (!isMailyContent && !isHtmlContent) {
        throw new BadRequestException(
          editorType === 'html' ? 'Content must be a valid HTML content' : 'Content must be a valid Maily JSON content'
        );
      }

      if (editorType === 'html' && !isHtmlContent) {
        throw new BadRequestException('Content must be a valid HTML content');
      } else if (editorType === 'block' && !isMailyContent) {
        throw new BadRequestException('Content must be a valid Maily JSON content');
      }
    }

    const issues = await this.buildLayoutIssuesUsecase.execute(
      BuildLayoutIssuesCommand.create({
        controlSchema: layoutControlSchema,
        controlValues,
        resourceOrigin: command.layoutDto.__source ? ResourceOriginEnum.NOVU_CLOUD : ResourceOriginEnum.EXTERNAL,
        environmentId: command.environmentId,
        organizationId: command.organizationId,
        userId: command.userId,
      })
    );

    if (Object.keys(issues).length > 0) {
      throw new BadRequestException({ message: 'Layout has validation issues', ...issues });
    }
  }

  private async upsertControlValues(command: UpsertLayoutCommand, layoutId: string) {
    const {
      layoutDto: { controlValues },
    } = command;
    const doNothing = typeof controlValues === 'undefined';
    if (doNothing) {
      return null;
    }

    const shouldDelete = controlValues === null;
    if (shouldDelete) {
      // Awaited, so the layout read after this save shows the controls gone.
      await this.controlValuesRepository.delete({
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        _layoutId: layoutId,
        level: ControlValuesLevelEnum.LAYOUT_CONTROLS,
      });

      return null;
    }

    return this.upsertControlValuesUseCase.execute(
      UpsertControlValuesCommand.create({
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        layoutId,
        level: ControlValuesLevelEnum.LAYOUT_CONTROLS,
        // biome-ignore lint/plugin: existing control values cast is outside this change
        newControlValues: controlValues as unknown as Record<string, unknown>,
      })
    );
  }

  private mixpanelTrack(command: UpsertLayoutCommand, eventName: string) {
    this.analyticsService.mixpanelTrack(eventName, command.userId, {
      _organization: command.organizationId,
      name: command.layoutDto.name,
      source: command.layoutDto.__source,
    });
  }

  /** Returns the report of the default locale's translation when turning translations on created it. */
  private async toggleTranslationsForLayout(
    command: UpsertLayoutCommand,
    layoutDto: LayoutDtoV0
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
        enabled: command.layoutDto.isTranslationEnabled,
        resourceId: layoutDto.identifier,
        resourceType: LocalizationResourceEnum.LAYOUT,
        organizationId: command.organizationId,
        environmentId: command.environmentId,
        userId: command.userId,
        resourceEntity: layoutDto,
      });
    } catch (error) {
      this.logger.error(
        `Failed to ${command.layoutDto.isTranslationEnabled ? 'enable' : 'disable'} translations for layout`,
        {
          layoutId: layoutDto.identifier,
          enabled: command.layoutDto.isTranslationEnabled,
          organizationId: command.organizationId,
          error: error instanceof Error ? error.message : String(error),
        }
      );

      throw error;
    }
  }
}
