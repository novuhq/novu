import { ConflictException, Injectable } from '@nestjs/common';
import { AnalyticsService, AuditLogService, GetLayoutCommandV0, GetLayoutUseCaseV0 } from '@novu/application-generic';
import { LayoutRepository } from '@novu/dal';
import { AuditActionEnum, ResourceOriginEnum } from '@novu/shared';
import { CheckLayoutIsUsedCommand, CheckLayoutIsUsedUseCase } from '../check-layout-is-used';
import { CreateLayoutChangeCommand, CreateLayoutChangeUseCase } from '../create-layout-change';
import { layoutResource } from '../layout-audit';
import { DeleteLayoutCommand } from './delete-layout.command';

@Injectable()
export class DeleteLayoutUseCase {
  constructor(
    private getLayoutUseCase: GetLayoutUseCaseV0,
    private checkLayoutIsUsed: CheckLayoutIsUsedUseCase,
    private createLayoutChange: CreateLayoutChangeUseCase,
    private layoutRepository: LayoutRepository,
    private analyticsService: AnalyticsService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: DeleteLayoutCommand): Promise<void> {
    const getLayoutCommand = GetLayoutCommandV0.create({
      layoutIdOrInternalId: command.layoutId,
      environmentId: command.environmentId,
      organizationId: command.organizationId,
    });

    const layout = await this.getLayoutUseCase.execute(getLayoutCommand);

    const isUsed = await this.checkLayoutIsUsed.execute(
      CheckLayoutIsUsedCommand.create({
        environmentId: command.environmentId,
        layoutId: command.layoutId,
        organizationId: command.organizationId,
      })
    );

    if (isUsed) {
      throw new ConflictException(`Layout with id ${command.layoutId} is being used so it can not be deleted`);
    }

    if (layout.isDefault) {
      throw new ConflictException(
        `Layout with id ${command.layoutId} is being used as your default layout, so it can not be deleted`
      );
    }

    await this.layoutRepository.deleteLayout(command.layoutId, layout._environmentId, layout._organizationId);

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.LAYOUT_DELETED,
      environmentId: command.environmentId,
      resource: layoutResource(layout),
    }));

    await this.createChange(command, layout.origin);

    this.analyticsService.track('[Layout] - Delete', command.userId, {
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
      layoutId: command.layoutId,
    });
  }

  private async createChange(command: DeleteLayoutCommand, origin?: ResourceOriginEnum): Promise<void> {
    if (origin === ResourceOriginEnum.NOVU_CLOUD || origin === ResourceOriginEnum.EXTERNAL) {
      return;
    }

    const createLayoutChangeCommand = CreateLayoutChangeCommand.create({
      environmentId: command.environmentId,
      layoutId: command.layoutId,
      organizationId: command.organizationId,
      userId: command.userId,
    });

    const isDeleteChange = true;
    await this.createLayoutChange.execute(createLayoutChangeCommand, isDeleteChange);
  }
}
