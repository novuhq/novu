import {
  Body,
  ClassSerializerInterceptor,
  Controller,
  Delete,
  Get,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  AuditLogService,
  type AuditScope,
  DeletePreferencesCommand,
  DeletePreferencesUseCase,
  GetPreferences,
  GetPreferencesCommand,
  UpsertPreferences,
  UpsertUserWorkflowPreferencesCommand,
  UserSession,
  workflowResource,
} from '@novu/application-generic';
import { NotificationTemplateRepository } from '@novu/dal';
import { AuditActionEnum, PreferencesTypeEnum, UserSessionData } from '@novu/shared';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { UpsertPreferencesDto } from './dtos/upsert-preferences.dto';

/**
 * @deprecated - set workflow preferences using the `/workflows` endpoint instead
 */
@Controller('/preferences')
@UseInterceptors(ClassSerializerInterceptor)
@RequireAuthentication()
@ApiExcludeController()
export class PreferencesController {
  constructor(
    private upsertPreferences: UpsertPreferences,
    private getPreferences: GetPreferences,
    private deletePreferences: DeletePreferencesUseCase,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private auditLogService: AuditLogService
  ) {}

  @Get('/')
  async get(@UserSession() user: UserSessionData, @Query('workflowId') workflowId: string) {
    return this.getPreferences.execute(
      GetPreferencesCommand.create({
        templateId: workflowId,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
      })
    );
  }

  @Post('/')
  async upsert(@Body() data: UpsertPreferencesDto, @UserSession() user: UserSessionData) {
    const audit = await this.auditLogService.forOrganization(user.organizationId);
    const before = await audit.read(() => this.readSetPreferences(user, data.workflowId));

    const saved = await this.upsertPreferences.upsertUserWorkflowPreferences(
      UpsertUserWorkflowPreferencesCommand.create({
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        preferences: data.preferences,
        templateId: data.workflowId,
      })
    );

    await this.recordPreferences(audit, user, data.workflowId, before);

    return saved;
  }

  @Delete('/')
  async delete(@UserSession() user: UserSessionData, @Query('workflowId') workflowId: string) {
    const audit = await this.auditLogService.forOrganization(user.organizationId);
    const before = await audit.read(() => this.readSetPreferences(user, workflowId));

    const deleted = await this.deletePreferences.execute(
      DeletePreferencesCommand.create({
        templateId: workflowId,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
        userId: user._id,
        type: PreferencesTypeEnum.USER_WORKFLOW,
      })
    );

    await this.recordPreferences(audit, user, workflowId, before);

    return deleted;
  }

  /** The preferences set on a workflow through this route, before and after it changed them. */
  private async recordPreferences(
    audit: AuditScope,
    user: UserSessionData,
    workflowId: string,
    before: unknown
  ): Promise<void> {
    await audit.record(async () => {
      const [workflow, after] = await Promise.all([
        this.notificationTemplateRepository.findById(workflowId, user.environmentId),
        this.readSetPreferences(user, workflowId),
      ]);

      return workflow
        ? {
            action: AuditActionEnum.WORKFLOW_PREFERENCES_UPDATED,
            environmentId: user.environmentId,
            resource: workflowResource(workflow),
            before: { preferences: before ?? null },
            after: { preferences: after ?? null },
          }
        : undefined;
    });
  }

  private async readSetPreferences(user: UserSessionData, workflowId: string) {
    const preferences = await this.getPreferences.safeExecute(
      GetPreferencesCommand.create({
        templateId: workflowId,
        environmentId: user.environmentId,
        organizationId: user.organizationId,
      })
    );

    return preferences?.source?.[PreferencesTypeEnum.USER_WORKFLOW] ?? null;
  }
}
