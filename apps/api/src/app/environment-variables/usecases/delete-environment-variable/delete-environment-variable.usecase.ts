import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService } from '@novu/application-generic';
import { EnvironmentRepository, EnvironmentVariableEntity, EnvironmentVariableRepository } from '@novu/dal';
import { AuditActionEnum } from '@novu/shared';
import {
  environmentVariableEnvironments,
  environmentVariableResource,
  environmentVariableUpdate,
  findValueEnvironmentNames,
} from '../environment-variable-audit';
import { DeleteEnvironmentVariableCommand } from './delete-environment-variable.command';

type DeletedVariable = Pick<EnvironmentVariableEntity, '_id' | 'key' | 'type' | 'isSecret' | 'values'>;

@Injectable()
export class DeleteEnvironmentVariable {
  constructor(
    private environmentVariableRepository: EnvironmentVariableRepository,
    private environmentRepository: EnvironmentRepository,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: DeleteEnvironmentVariableCommand): Promise<void> {
    const existing = await this.environmentVariableRepository.findOne(
      { key: command.variableKey, _organizationId: command.organizationId },
      ['_id', 'key', 'type', 'isSecret', 'values']
    );

    if (!existing) {
      throw new NotFoundException(`Environment variable with key "${command.variableKey}" not found`);
    }

    if (command.restrictToUserEnvironment) {
      await this.deleteScopedEnvironmentValue(command, existing);

      return;
    }

    await this.environmentVariableRepository.delete({
      _id: existing._id,
      _organizationId: command.organizationId,
    });

    await this.recordDeleted(command, existing);
  }

  private async deleteScopedEnvironmentValue(
    command: DeleteEnvironmentVariableCommand,
    existing: DeletedVariable
  ): Promise<void> {
    const callerEnvironmentId = command.environmentId;

    if (!callerEnvironmentId) {
      throw new ForbiddenException(
        'This authentication scheme is scoped to a single environment and cannot delete a shared environment variable without an authenticated environment.'
      );
    }

    const hasCallerValue = existing.values.some((value) => value._environmentId === callerEnvironmentId);

    if (!hasCallerValue) {
      throw new NotFoundException(
        `Environment variable with key "${command.variableKey}" has no value for the authenticated environment`
      );
    }

    await this.environmentVariableRepository.update(
      { _id: existing._id, _organizationId: command.organizationId },
      { $pull: { values: { _environmentId: callerEnvironmentId } } }
    );

    // Remove the org-level record when no per-environment values remain.
    // Scoped to empty values so a concurrent sibling-env write cannot be wiped.
    let deletedCount: number;

    try {
      ({ deletedCount } = await this.environmentVariableRepository.delete({
        _id: existing._id,
        _organizationId: command.organizationId,
        values: { $size: 0 },
      }));
    } catch (error) {
      // The caller's value is gone already: that records even when removing the then-empty variable fails.
      await this.recordValueRemoved(command, existing, callerEnvironmentId);

      throw error;
    }

    if (deletedCount > 0) {
      await this.recordDeleted(command, existing);

      return;
    }

    await this.recordValueRemoved(command, existing, callerEnvironmentId);
  }

  /** Only the caller's environment lost its value: the variable stays, so this is an update. */
  private async recordValueRemoved(
    command: DeleteEnvironmentVariableCommand,
    existing: DeletedVariable,
    callerEnvironmentId: string
  ): Promise<void> {
    await this.auditLogService.record(command.organizationId, async () => {
      const remaining = {
        ...existing,
        values: existing.values.filter((value) => value._environmentId !== callerEnvironmentId),
      };
      const environmentNames = await findValueEnvironmentNames(
        this.environmentRepository,
        command.organizationId,
        existing
      );

      return {
        action: AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED,
        resource: environmentVariableResource(existing),
        ...environmentVariableUpdate(existing, remaining, environmentNames),
      };
    });
  }

  private async recordDeleted(command: DeleteEnvironmentVariableCommand, variable: DeletedVariable): Promise<void> {
    await this.auditLogService.record(command.organizationId, async () => ({
      action: AuditActionEnum.ENVIRONMENT_VARIABLE_DELETED,
      resource: environmentVariableResource(variable),
      ...environmentVariableEnvironments(
        variable,
        await findValueEnvironmentNames(this.environmentRepository, command.organizationId, variable)
      ),
    }));
  }
}
