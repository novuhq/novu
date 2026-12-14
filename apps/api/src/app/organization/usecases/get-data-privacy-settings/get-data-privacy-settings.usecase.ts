import { Injectable, NotFoundException } from '@nestjs/common';
import { checkDataPrivacyAccess, DataPrivacyAccessEnum, FeatureFlagsService } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import { DataPrivacySettingsDto } from '../../dtos/data-privacy-settings.dto';
import { mapDataPrivacySettingsToDto } from '../../dtos/dto.mapper';
import { assertDataPrivacySettingsAvailable } from '../../utils/data-privacy-access';
import { GetDataPrivacySettingsCommand } from './get-data-privacy-settings.command';

@Injectable()
export class GetDataPrivacySettings {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagsService: FeatureFlagsService
  ) {}

  async execute(command: GetDataPrivacySettingsCommand): Promise<DataPrivacySettingsDto> {
    const access = await checkDataPrivacyAccess(
      { featureFlagsService: this.featureFlagsService, organizationRepository: this.organizationRepository },
      { organizationId: command.organizationId, userId: command.userId }
    );
    assertDataPrivacySettingsAvailable(access);

    // From the primary: the dashboard reads the settings again right after a save.
    const organization = await this.organizationRepository.findOne(
      { _id: command.organizationId },
      'dataPrivacySettings',
      { readPreference: 'primary' }
    );

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    return mapDataPrivacySettingsToDto(organization.dataPrivacySettings, access !== DataPrivacyAccessEnum.RBAC_OFF);
  }
}
