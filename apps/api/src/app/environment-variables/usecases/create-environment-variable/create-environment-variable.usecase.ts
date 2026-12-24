import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { AuditLogService, encryptSecret, ResourceValidatorService } from '@novu/application-generic';
import { EnvironmentRepository, EnvironmentVariableRepository, ErrorCodesEnum } from '@novu/dal';
import { AuditActionEnum, EnvironmentVariableType, SECRET_MASK } from '@novu/shared';
import { EnvironmentVariableResponseDto } from '../../dtos/environment-variable-response.dto';
import {
  environmentVariableEnvironments,
  environmentVariableResource,
  findValueEnvironmentNames,
} from '../environment-variable-audit';
import { toEnvironmentVariableResponseDto } from '../get-environment-variables/get-environment-variables.usecase';
import { validateEnvironmentVariableValues } from '../validate-environment-variable-values';
import { CreateEnvironmentVariableCommand } from './create-environment-variable.command';

@Injectable()
export class CreateEnvironmentVariable {
  constructor(
    private environmentVariableRepository: EnvironmentVariableRepository,
    private environmentRepository: EnvironmentRepository,
    private resourceValidatorService: ResourceValidatorService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: CreateEnvironmentVariableCommand): Promise<EnvironmentVariableResponseDto> {
    await this.resourceValidatorService.validateEnvironmentVariablesLimit(command.organizationId);

    const existing = await this.environmentVariableRepository.findOne(
      { _organizationId: command.organizationId, key: command.key },
      ['_id']
    );

    if (existing) {
      throw new ConflictException(`Environment variable with key "${command.key}" already exists`);
    }

    const incomingValues = command.values ?? [];

    await validateEnvironmentVariableValues(this.environmentRepository, command.organizationId, incomingValues, {
      restrictToUserEnvironment: command.restrictToUserEnvironment,
      userEnvironmentId: command.environmentId,
    });

    const maskedValue = incomingValues.find((v) => v.value === SECRET_MASK);
    if (maskedValue) {
      throw new BadRequestException(
        'Submitted value matches the secret mask placeholder; provide the real value or omit the entry.'
      );
    }

    const values = incomingValues.map((v) => ({
      _environmentId: v._environmentId,
      value: encryptSecret(v.value),
    }));

    try {
      const created = await this.environmentVariableRepository.create({
        _organizationId: command.organizationId,
        key: command.key,
        type: command.type ?? EnvironmentVariableType.STRING,
        isSecret: command.isSecret ?? false,
        values,
        _updatedBy: command.userId,
      });

      await this.auditLogService.record(command.organizationId, async () => ({
        action: AuditActionEnum.ENVIRONMENT_VARIABLE_CREATED,
        resource: environmentVariableResource(created),
        ...environmentVariableEnvironments(
          created,
          await findValueEnvironmentNames(this.environmentRepository, command.organizationId, created)
        ),
      }));

      return toEnvironmentVariableResponseDto(created);
    } catch (error: unknown) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code: number }).code === ErrorCodesEnum.DUPLICATE_KEY
      ) {
        throw new ConflictException(`Environment variable with key "${command.key}" already exists`);
      }

      throw error;
    }
  }
}
