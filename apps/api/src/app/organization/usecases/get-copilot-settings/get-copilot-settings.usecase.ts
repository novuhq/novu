import { Injectable, NotFoundException } from '@nestjs/common';
import { CommunityOrganizationRepository } from '@novu/dal';
import { CopilotSettingsDto } from '../../dtos/copilot-settings.dto';
import { mapCopilotSettingsToDto } from '../../dtos/dto.mapper';
import { GetCopilotSettingsCommand } from './get-copilot-settings.command';

@Injectable()
export class GetCopilotSettings {
  constructor(private organizationRepository: CommunityOrganizationRepository) {}

  async execute(command: GetCopilotSettingsCommand): Promise<CopilotSettingsDto> {
    // From the primary: the dashboard reads the settings again right after a save, and a secondary still behind it
    // would turn Copilot back off on the page that just turned it on.
    const organization = await this.organizationRepository.findOne({ _id: command.organizationId }, 'copilotSettings', {
      readPreference: 'primary',
    });

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    return mapCopilotSettingsToDto(organization.copilotSettings);
  }
}
