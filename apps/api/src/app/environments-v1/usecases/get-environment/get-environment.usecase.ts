import { Injectable, NotFoundException } from '@nestjs/common';
import { resolveEnvironmentForOrganization } from '@novu/application-generic';
import { EnvironmentRepository } from '@novu/dal';
import { EnvironmentResponseDto } from '../../dtos/environment-response.dto';
import { GetEnvironmentCommand } from './get-environment.command';

@Injectable()
export class GetEnvironment {
  constructor(private environmentRepository: EnvironmentRepository) {}

  async execute(command: GetEnvironmentCommand): Promise<EnvironmentResponseDto> {
    const environment = await resolveEnvironmentForOrganization(
      this.environmentRepository,
      command.environmentId,
      command.organizationId
    );

    if (!environment) {
      throw new NotFoundException(`Environment ${command.environmentId} not found`);
    }

    return environment;
  }
}
