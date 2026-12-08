import { Injectable } from '@nestjs/common';
import { AnalyticsService, AuditLogService, GetLayoutUseCaseV0, PinoLogger } from '@novu/application-generic';
import { ChangeRepository, LayoutEntity, LayoutRepository } from '@novu/dal';
import { AuditActionEnum, ChangeEntityTypeEnum, ResourceOriginEnum } from '@novu/shared';

import { EnvironmentId, LayoutId, OrganizationId } from '../../types';
import { CreateDefaultLayoutChangeCommand } from '../create-default-layout-change/create-default-layout-change.command';
import { CreateDefaultLayoutChangeUseCase } from '../create-default-layout-change/create-default-layout-change.usecase';
import { layoutResource } from '../layout-audit';
import { SetDefaultLayoutCommand } from './set-default-layout.command';

@Injectable()
export class SetDefaultLayoutUseCase {
  constructor(
    private getLayoutV0: GetLayoutUseCaseV0,
    private createDefaultLayoutChange: CreateDefaultLayoutChangeUseCase,
    private layoutRepository: LayoutRepository,
    private changeRepository: ChangeRepository,
    private analyticsService: AnalyticsService,
    private logger: PinoLogger,
    private auditLogService: AuditLogService
  ) {
    this.logger.setContext(this.constructor.name);
  }

  async execute(command: SetDefaultLayoutCommand) {
    const isV2Layout =
      command.origin === ResourceOriginEnum.NOVU_CLOUD || command.origin === ResourceOriginEnum.EXTERNAL;

    const layout = await this.getLayoutV0.execute({
      layoutIdOrInternalId: command.layoutId,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
      type: command.type,
      origin: command.origin,
    });

    const existingDefaultLayout = await this.findExistingDefaultLayout(layout._id as string, command, isV2Layout);
    const existingDefaultLayoutId = existingDefaultLayout?._id;

    if (!existingDefaultLayoutId) {
      await this.createDefaultChange(command, isV2Layout);

      return;
    }

    try {
      await this.setIsDefaultForLayout(existingDefaultLayoutId, command.environmentId, command.organizationId, false);

      if (!isV2Layout) {
        await this.setIsDefaultForLayout(layout._id as string, command.environmentId, command.organizationId, true);
      }

      // Recorded once the default has moved, so the change bookkeeping below can't hide it by failing.
      await this.auditLogService.record(command.organizationId, () => ({
        action: AuditActionEnum.LAYOUT_DEFAULT_SET,
        environmentId: command.environmentId,
        resource: layoutResource(layout),
        details: { previousDefaultLayout: existingDefaultLayout.name },
      }));

      if (!isV2Layout) {
        const existingParentChangeId = await this.getParentChangeId(command.environmentId, existingDefaultLayoutId);
        const previousDefaultLayoutChangeId = await this.changeRepository.getChangeId(
          command.environmentId,
          ChangeEntityTypeEnum.DEFAULT_LAYOUT,
          existingDefaultLayoutId
        );

        await this.createLayoutChangeForPreviousDefault(
          command,
          existingDefaultLayoutId,
          previousDefaultLayoutChangeId,
          isV2Layout
        );

        await this.createDefaultChange(
          {
            ...command,
            parentChangeId: existingParentChangeId || previousDefaultLayoutChangeId,
          },
          isV2Layout
        );
      }

      this.analyticsService.track('[Layout] - Set default layout', command.userId, {
        _organizationId: command.organizationId,
        _environmentId: command.environmentId,
        newDefaultLayoutId: layout._id,
        previousDefaultLayout: existingDefaultLayoutId,
      });
    } catch (error) {
      this.logger.error({ err: error });
      // TODO: Rollback through transactions
    }
  }

  private async createLayoutChangeForPreviousDefault(
    command: SetDefaultLayoutCommand,
    layoutId: LayoutId,
    changeId: string,
    isV2Layout: boolean
  ) {
    await this.createDefaultChange({ ...command, layoutId, changeId }, isV2Layout);
  }

  private async findExistingDefaultLayout(
    layoutId: LayoutId,
    command: SetDefaultLayoutCommand,
    isV2Layout: boolean
  ): Promise<LayoutEntity | undefined> {
    const defaultLayout = await this.layoutRepository.findOne({
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      isDefault: true,
      ...(isV2Layout ? { type: command.type, origin: command.origin } : {}),
      _id: { $ne: layoutId },
    });

    return defaultLayout ?? undefined;
  }

  private async setIsDefaultForLayout(
    layoutId: LayoutId,
    environmentId: EnvironmentId,
    organizationId: OrganizationId,
    isDefault: boolean
  ): Promise<void> {
    await this.layoutRepository.updateIsDefault(layoutId, environmentId, organizationId, isDefault);
  }

  private async createDefaultChange(command: CreateDefaultLayoutChangeCommand, isV2Layout: boolean) {
    if (isV2Layout) {
      return;
    }

    const createLayoutChangeCommand = CreateDefaultLayoutChangeCommand.create({
      environmentId: command.environmentId,
      layoutId: command.layoutId,
      organizationId: command.organizationId,
      userId: command.userId,
      changeId: command.changeId,
      parentChangeId: command.parentChangeId,
    });

    await this.createDefaultLayoutChange.execute(createLayoutChangeCommand);
  }

  private async getParentChangeId(environmentId: string, layoutId: string) {
    const parentChangeId = await this.changeRepository.getParentId(
      environmentId,
      ChangeEntityTypeEnum.DEFAULT_LAYOUT,
      layoutId
    );

    return parentChangeId;
  }
}
