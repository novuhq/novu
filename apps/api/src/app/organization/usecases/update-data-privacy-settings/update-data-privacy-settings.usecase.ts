import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AnalyticsService,
  AuditLogService,
  checkDataPrivacyAccess,
  DataPrivacyAccessEnum,
  FeatureFlagsService,
} from '@novu/application-generic';
import { CommunityOrganizationRepository } from '@novu/dal';
import {
  AuditActionEnum,
  AuditResourceTypeEnum,
  type DataPrivacySettings,
  resolveDataPrivacySettings,
  validateSensitiveFields,
} from '@novu/shared';
import { DataPrivacySettingsDto } from '../../dtos/data-privacy-settings.dto';
import { mapDataPrivacySettingsToDto } from '../../dtos/dto.mapper';
import { assertDataPrivacySettingsAvailable } from '../../utils/data-privacy-access';
import { getUserName } from '../../utils/get-user-name';
import { UpdateDataPrivacySettingsCommand } from './update-data-privacy-settings.command';

@Injectable()
export class UpdateDataPrivacySettings {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private featureFlagsService: FeatureFlagsService,
    private analyticsService: AnalyticsService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateDataPrivacySettingsCommand): Promise<DataPrivacySettingsDto> {
    const access = await checkDataPrivacyAccess(
      { featureFlagsService: this.featureFlagsService, organizationRepository: this.organizationRepository },
      { organizationId: command.organizationId, userId: command.userId }
    );
    assertDataPrivacySettingsAvailable(access);
    const isRbacEnabled = access === DataPrivacyAccessEnum.ENABLED;

    const wordsError = command.sensitiveFields && validateSensitiveFields(command.sensitiveFields);
    if (wordsError) {
      throw new BadRequestException(wordsError);
    }

    // From the primary: the changes are merged into what's stored, and the audit log shows what they replaced.
    const organization = await this.organizationRepository.findOne(
      { _id: command.organizationId },
      'name dataPrivacySettings',
      { readPreference: 'primary' }
    );

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    if (!command.hide && !command.filter && !command.sensitiveFields) {
      return mapDataPrivacySettingsToDto(organization.dataPrivacySettings, isRbacEnabled);
    }

    const before = resolveDataPrivacySettings(organization.dataPrivacySettings);
    const after: DataPrivacySettings = {
      hide: {
        enabled: command.hide?.enabled ?? before.hide.enabled,
        payload: command.hide?.payload ?? before.hide.payload,
        messageContent: command.hide?.messageContent ?? before.hide.messageContent,
        subscriber: command.hide?.subscriber ?? before.hide.subscriber,
      },
      filter: {
        enabled: command.filter?.enabled ?? before.filter.enabled,
      },
      sensitiveFields: command.sensitiveFields ?? before.sensitiveFields,
    };

    // Without RBAC every member can read the API key, so Hide and Filter would protect nothing. They can still be
    // turned off, with the words; nothing else saves while either stays on.
    if (!isRbacEnabled && (after.hide.enabled || after.filter.enabled)) {
      throw new ForbiddenException('Hide and Filter need role-based access control. Turn it on to use them.');
    }

    // The whole settings are written: the dashboard sends the whole form, so the last save wins.
    const saved = await this.organizationRepository.findOneAndUpdate(
      { _id: command.organizationId },
      {
        $set: {
          dataPrivacySettings: {
            ...after,
            updatedBy: { _userId: command.user.impersonatorId ?? command.userId, name: getUserName(command.user) },
            updatedAt: new Date().toISOString(),
          },
        },
      },
      { new: true, projection: 'dataPrivacySettings' }
    );

    if (!saved) {
      throw new NotFoundException('Organization not found');
    }

    await this.auditLogService.record(command.organizationId, () => ({
      action: AuditActionEnum.ORGANIZATION_UPDATED,
      resource: { type: AuditResourceTypeEnum.ORGANIZATION, id: command.organizationId, name: organization.name },
      before: { dataPrivacy: before },
      after: { dataPrivacy: after },
    }));

    this.analyticsService.mixpanelTrack('Data Privacy Settings Updated', command.userId, {
      _organization: command.organizationId,
      ...turned('hideTurned', before.hide.enabled, after.hide.enabled),
      ...turned('filterTurned', before.filter.enabled, after.filter.enabled),
      wordsAdded: countMissing(after.sensitiveFields, before.sensitiveFields),
      wordsRemoved: countMissing(before.sensitiveFields, after.sensitiveFields),
    });

    return mapDataPrivacySettingsToDto(saved.dataPrivacySettings, isRbacEnabled);
  }
}

/** `on` or `off` under `key` when a setting was turned on or off, nothing when it stayed as it was. */
function turned(key: string, wasEnabled: boolean, isEnabled: boolean): Record<string, 'on' | 'off'> {
  return wasEnabled === isEnabled ? {} : { [key]: isEnabled ? 'on' : 'off' };
}

/** How many of `words` aren't in `list`. */
function countMissing(words: string[], list: string[]): number {
  return words.filter((word) => !list.includes(word)).length;
}
