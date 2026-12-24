import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, runWithoutAuditRecording } from '@novu/application-generic';
import { EnvironmentRepository, IntegrationRepository } from '@novu/dal';
import { AuditActionEnum, EnvironmentEnum, PROTECTED_ENVIRONMENTS } from '@novu/shared';
import { RemoveIntegrationCommand } from '../../../integrations/usecases/remove-integration/remove-integration.command';
import { RemoveIntegration } from '../../../integrations/usecases/remove-integration/remove-integration.usecase';
import { environmentResource } from '../environment-audit';
import { DeleteEnvironmentCommand } from './delete-environment.command';

@Injectable()
export class DeleteEnvironment {
  constructor(
    private environmentRepository: EnvironmentRepository,
    private removeIntegration: RemoveIntegration,
    private integrationRepository: IntegrationRepository,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: DeleteEnvironmentCommand): Promise<void> {
    if (
      command.restrictToUserEnvironment &&
      command.userEnvironmentId &&
      command.environmentId !== command.userEnvironmentId
    ) {
      throw new ForbiddenException(
        'This authentication scheme is scoped to a single environment and cannot delete a different environment. ' +
          'Use credentials from the target environment, or authenticate with a session token.'
      );
    }

    const environment = await this.environmentRepository.findOne({
      _id: command.environmentId,
      _organizationId: command.organizationId,
    });

    if (!environment) {
      throw new NotFoundException(`Environment ${command.environmentId} not found`);
    }

    if (PROTECTED_ENVIRONMENTS.includes(environment.name as EnvironmentEnum)) {
      throw new BadRequestException(
        `The ${environment.name} environment is protected and cannot be deleted. Only custom environments can be deleted.`
      );
    }

    await this.environmentRepository.delete({
      _id: command.environmentId,
      _organizationId: command.organizationId,
    });

    // Recorded once the environment is gone: a cleanup below that fails can't hide the deletion.
    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.ENVIRONMENT_DELETED,
      environmentId: environment._id,
      resource: environmentResource(environment),
    }));

    const integrations = await this.integrationRepository.find({
      _organizationId: command.organizationId,
      _environmentId: command.environmentId,
    });

    // Its integrations go with it: one deleted environment.
    await runWithoutAuditRecording(async () => {
      for (const integration of integrations) {
        await this.removeIntegration.execute(
          RemoveIntegrationCommand.create({
            organizationId: command.organizationId,
            integrationId: integration._id,
            userId: command.userId,
            environmentId: command.environmentId,
          })
        );
      }
    });
  }
}
