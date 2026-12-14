import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EnvironmentRepository, NotificationTemplateRepository } from '@novu/dal';
import { GetEnvironmentTagsDto } from '../../dtos/get-environment-tags.dto';
import { resolveEnvironmentForOrganization } from '../../utils/resolve-environment-for-organization';
import { GetEnvironmentTagsCommand } from './get-environment-tags.command';

@Injectable()
export class GetEnvironmentTags {
  constructor(
    private environmentRepository: EnvironmentRepository,
    private notificationTemplateRepository: NotificationTemplateRepository
  ) {}

  async execute(command: GetEnvironmentTagsCommand): Promise<GetEnvironmentTagsDto[]> {
    const environment = await this.resolveEnvironment(command);

    if (!environment) {
      throw new NotFoundException(`Environment ${command.environmentIdOrIdentifier} not found`);
    }

    if (command.scopedToEnvironmentId && String(environment._id) !== command.scopedToEnvironmentId) {
      throw new ForbiddenException(
        'This authentication scheme is scoped to a single environment and cannot target a different `_environmentId`. ' +
          'Use credentials from the target environment, or authenticate with a session token.'
      );
    }

    const notificationTemplates = await this.notificationTemplateRepository.find({
      _environmentId: environment._id,
      tags: { $exists: true, $type: 'array', $ne: [] },
    });

    const tags = notificationTemplates.flatMap((template) => template.tags);
    const uniqueTags = Array.from(new Set(tags));

    return this.sanitizeTags(uniqueTags);
  }

  private resolveEnvironment(command: GetEnvironmentTagsCommand) {
    return resolveEnvironmentForOrganization(
      this.environmentRepository,
      command.environmentIdOrIdentifier,
      command.organizationId
    );
  }

  private sanitizeTags(tags: string[]): GetEnvironmentTagsDto[] {
    return tags.filter((tag) => tag != null && tag !== '').map((tag) => ({ name: tag }));
  }
}
