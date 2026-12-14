import { Injectable } from '@nestjs/common';
import { checkDataPrivacyAccess, DataPrivacyAccessEnum, FeatureFlagsService } from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import { isSensitiveFieldListInUse, resolveDataPrivacySettings } from '@novu/shared';
import { SensitiveFieldsDto } from '../../dtos/data-privacy-settings.dto';
import { GetSensitiveFieldsCommand } from './get-sensitive-fields.command';

/** The words every member sees matched in the payload schema: none while Data privacy is off or no setting uses them. */
@Injectable()
export class GetSensitiveFields {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagsService: FeatureFlagsService
  ) {}

  async execute(command: GetSensitiveFieldsCommand): Promise<SensitiveFieldsDto> {
    const access = await checkDataPrivacyAccess(
      { featureFlagsService: this.featureFlagsService, organizationRepository: this.organizationRepository },
      { organizationId: command.organizationId, userId: command.userId }
    );

    if (access !== DataPrivacyAccessEnum.ENABLED) {
      return { words: [] };
    }

    // From the primary: the dashboard reads the words again right after the settings are saved.
    const organization = await this.organizationRepository.findOne(
      { _id: command.organizationId },
      'dataPrivacySettings',
      { readPreference: 'primary' }
    );
    const settings = resolveDataPrivacySettings(organization?.dataPrivacySettings);

    return { words: isSensitiveFieldListInUse(settings) ? settings.sensitiveFields : [] };
  }
}
