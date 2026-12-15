import { Injectable, NotFoundException } from '@nestjs/common';
import { assertDataPrivacyEnabled, FeatureFlagsService } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import { resolveDataPrivacySettings } from '@novu/shared';
import { DataPrivacySettingsDto } from '../../dtos/data-privacy-settings.dto';
import { GetDataPrivacySettingsCommand } from './get-data-privacy-settings.command';

@Injectable()
export class GetDataPrivacySettings {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagsService: FeatureFlagsService
  ) {}

  async execute(command: GetDataPrivacySettingsCommand): Promise<DataPrivacySettingsDto> {
    await assertDataPrivacyEnabled(
      { featureFlagsService: this.featureFlagsService, organizationRepository: this.organizationRepository },
      { organizationId: command.organizationId, userId: command.userId }
    );

    // From the primary, so a read right after a save sees it.
    const organization = await this.organizationRepository.findOne(
      { _id: command.organizationId },
      'dataPrivacySettings',
      { readPreference: 'primary' }
    );

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    return resolveDataPrivacySettings(organization.dataPrivacySettings);
  }
}
