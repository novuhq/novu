import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditLogService, encryptSecret } from '@novu/application-generic';
import { EnvironmentRepository, EnvironmentVariableRepository } from '@novu/dal';
import { AuditActionEnum, SECRET_MASK } from '@novu/shared';
import { EnvironmentVariableResponseDto } from '../../dtos/environment-variable-response.dto';
import {
  environmentVariableAuditView,
  environmentVariableResource,
  environmentVariableSecretFields,
  findValueEnvironmentNames,
} from '../environment-variable-audit';
import { toEnvironmentVariableResponseDto } from '../get-environment-variables/get-environment-variables.usecase';
import { validateEnvironmentVariableValues } from '../validate-environment-variable-values';
import { UpdateEnvironmentVariableCommand } from './update-environment-variable.command';

@Injectable()
export class UpdateEnvironmentVariable {
  constructor(
    private environmentVariableRepository: EnvironmentVariableRepository,
    private environmentRepository: EnvironmentRepository,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateEnvironmentVariableCommand): Promise<EnvironmentVariableResponseDto> {
    const existing = await this.environmentVariableRepository.findOne(
      { key: command.variableKey, _organizationId: command.organizationId },
      '*'
    );

    if (!existing) {
      throw new NotFoundException(`Environment variable with key "${command.variableKey}" not found`);
    }

    if (
      command.restrictToUserEnvironment &&
      (command.key !== undefined || command.type !== undefined || command.isSecret !== undefined)
    ) {
      throw new ForbiddenException(
        'This authentication scheme is scoped to a single environment and cannot update shared environment variable metadata. ' +
          'Only per-environment values can be updated, or authenticate with a session token.'
      );
    }

    const updateBody: Record<string, unknown> = {};

    if (command.key !== undefined) {
      updateBody.key = command.key;
    }
    if (command.type !== undefined) {
      updateBody.type = command.type;
    }
    if (command.isSecret !== undefined) {
      updateBody.isSecret = command.isSecret;
    }

    if (command.values !== undefined) {
      await validateEnvironmentVariableValues(this.environmentRepository, command.organizationId, command.values, {
        restrictToUserEnvironment: command.restrictToUserEnvironment,
        userEnvironmentId: command.environmentId,
      });

      // Defense in depth: never let the public secret mask string be persisted as an
      // actual variable value. The dashboard returns mask strings on reads, so accepting
      // them on writes would silently overwrite real secrets.
      const maskedValue = command.values.find((v) => v.value === SECRET_MASK);
      if (maskedValue) {
        throw new BadRequestException(
          'Submitted value matches the secret mask placeholder; provide the real value or omit the entry to keep the existing one.'
        );
      }

      // PATCH semantics: merge values per `_environmentId` instead of replacing the
      // entire array. Envs not present in the request keep their existing values.
      const incomingByEnv = new Map(command.values.map((v) => [v._environmentId, v.value]));
      const mergedEnvIds = new Set<string>();

      const mergedValues = existing.values.map((v) => {
        if (incomingByEnv.has(v._environmentId)) {
          mergedEnvIds.add(v._environmentId);

          return {
            _environmentId: v._environmentId,
            value: encryptSecret(incomingByEnv.get(v._environmentId) as string),
          };
        }

        return { _environmentId: v._environmentId, value: v.value };
      });

      for (const [_environmentId, value] of incomingByEnv) {
        if (!mergedEnvIds.has(_environmentId)) {
          mergedValues.push({ _environmentId, value: encryptSecret(value) });
        }
      }

      updateBody.values = mergedValues;
    }

    if (Object.keys(updateBody).length === 0) {
      throw new BadRequestException('At least one field must be provided to update');
    }

    updateBody._updatedBy = command.userId;

    await this.environmentVariableRepository.update(
      { _id: existing._id, _organizationId: command.organizationId },
      { $set: updateBody }
    );

    const updatedKey = command.key ?? command.variableKey;
    const updated = await this.environmentVariableRepository.findOne(
      { key: updatedKey, _organizationId: command.organizationId },
      '*'
    );

    if (!updated) {
      throw new NotFoundException(`Environment variable with key "${updatedKey}" not found`);
    }

    await this.auditLogService.record(command.organizationId, async () => {
      const environmentNames = await findValueEnvironmentNames(
        this.environmentRepository,
        command.organizationId,
        existing,
        updated
      );

      return {
        action: AuditActionEnum.ENVIRONMENT_VARIABLE_UPDATED,
        resource: environmentVariableResource(updated),
        before: environmentVariableAuditView(existing, environmentNames),
        after: environmentVariableAuditView(updated, environmentNames),
        secretFields: environmentVariableSecretFields(existing, updated),
      };
    });

    return toEnvironmentVariableResponseDto(updated, {
      scopeToEnvironmentId: command.restrictToUserEnvironment ? command.environmentId : undefined,
    });
  }
}
