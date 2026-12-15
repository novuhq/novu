import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AnalyticsService,
  AuditLogService,
  assertDataPrivacyEnabled,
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
    await assertDataPrivacyEnabled(
      { featureFlagsService: this.featureFlagsService, organizationRepository: this.organizationRepository },
      { organizationId: command.organizationId, userId: command.userId }
    );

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

    const before = resolveDataPrivacySettings(organization.dataPrivacySettings);

    if (!command.hide && !command.filter && !command.sensitiveFields) {
      return before;
    }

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

    return resolveDataPrivacySettings(saved.dataPrivacySettings);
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
