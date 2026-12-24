import { HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { AnalyticsService, AuditLogService } from '@novu/application-generic';
import { CommunityOrganizationRepository, OrganizationEntity } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  AuditActionEnum,
  AuditResourceTypeEnum,
  DEFAULT_LOCALE,
  FeatureNameEnum,
  getFeatureForTierAsBoolean,
} from '@novu/shared';
import { GetOrganizationSettingsDto } from '../../dtos/get-organization-settings.dto';
import { UpdateOrganizationSettingsCommand } from './update-organization-settings.command';

@Injectable()
export class UpdateOrganizationSettings {
  constructor(
    private organizationRepository: CommunityOrganizationRepository,
    private analyticsService: AnalyticsService,
    private auditLogService: AuditLogService
  ) {}

  async execute(command: UpdateOrganizationSettingsCommand): Promise<GetOrganizationSettingsDto> {
    // From the primary: the audit log shows the settings this save replaced, even right after another save.
    const organization = await this.organizationRepository.findOne({ _id: command.organizationId }, undefined, {
      readPreference: 'primary',
    });

    if (!organization) {
      throw new NotFoundException('Organization not found');
    }

    this.validateTierRestrictions(command, organization);

    const updateFields = this.buildUpdateFields(command);

    if (Object.keys(updateFields).length === 0) {
      return this.buildSettingsResponse(organization);
    }

    await this.organizationRepository.updateOne({ _id: organization._id }, { $set: updateFields });
    await this.recordChanges(organization, updateFields);

    if (command.removeNovuBranding !== undefined) {
      this.analyticsService.mixpanelTrack('Remove Branding', command.userId, {
        _organization: command.organizationId,
        newStatus: command.removeNovuBranding,
      });
    }

    return this.buildSettingsResponse({
      ...organization,
      ...updateFields,
    });
  }

  /**
   * The default locale is a translation setting with an action of its own; Novu branding and the locales to translate
   * to are organization settings. Each records only the fields that changed.
   */
  private async recordChanges(organization: OrganizationEntity, updateFields: Partial<OrganizationEntity>) {
    const audit = await this.auditLogService.forOrganization(organization._id);
    const resource = { type: AuditResourceTypeEnum.ORGANIZATION, id: organization._id, name: organization.name };
    const current = this.buildSettingsResponse(organization);
    const updated = this.buildSettingsResponse({ ...organization, ...updateFields });

    if (updateFields.removeNovuBranding !== undefined || updateFields.targetLocales !== undefined) {
      await audit.record({
        action: AuditActionEnum.ORGANIZATION_UPDATED,
        resource,
        before: { removeNovuBranding: current.removeNovuBranding, targetLocales: current.targetLocales },
        after: { removeNovuBranding: updated.removeNovuBranding, targetLocales: updated.targetLocales },
      });
    }

    if (updateFields.defaultLocale !== undefined) {
      await audit.record({
        action: AuditActionEnum.TRANSLATION_DEFAULT_LOCALE_CHANGED,
        resource,
        before: { defaultLocale: current.defaultLocale },
        after: { defaultLocale: updated.defaultLocale },
      });
    }
  }

  private validateTierRestrictions(command: UpdateOrganizationSettingsCommand, organization: OrganizationEntity): void {
    // Only validate branding feature access if user is trying to update it
    if (command.removeNovuBranding !== undefined) {
      const canRemoveNovuBranding = getFeatureForTierAsBoolean(
        FeatureNameEnum.PLATFORM_REMOVE_NOVU_BRANDING_BOOLEAN,
        organization.apiServiceLevel || ApiServiceLevelEnum.FREE
      );

      if (!canRemoveNovuBranding) {
        throw new HttpException(
          {
            error: 'Payment Required',
            message:
              'Removing Novu branding is not allowed on the free plan. Please upgrade to a paid plan to access this feature.',
          },
          HttpStatus.PAYMENT_REQUIRED
        );
      }
    }

    if (command.targetLocales !== undefined || command.defaultLocale !== undefined) {
      const canUseTranslations = getFeatureForTierAsBoolean(
        FeatureNameEnum.AUTO_TRANSLATIONS,
        organization.apiServiceLevel || ApiServiceLevelEnum.FREE
      );

      if (!canUseTranslations) {
        throw new HttpException(
          {
            error: 'Payment Required',
            message:
              'Update of locales is a part of the translation feature. Please upgrade to a paid plan to access this feature.',
          },
          HttpStatus.PAYMENT_REQUIRED
        );
      }
    }
  }

  private buildUpdateFields(command: UpdateOrganizationSettingsCommand): Partial<OrganizationEntity> {
    const updateFields: Partial<OrganizationEntity> = {};

    if (command.removeNovuBranding !== undefined) {
      updateFields.removeNovuBranding = command.removeNovuBranding;
    }

    if (command.defaultLocale !== undefined) {
      updateFields.defaultLocale = command.defaultLocale;
    }

    if (command.targetLocales !== undefined) {
      updateFields.targetLocales = command.targetLocales;
    }

    return updateFields;
  }

  private buildSettingsResponse(organization: OrganizationEntity): GetOrganizationSettingsDto {
    return {
      removeNovuBranding: organization.removeNovuBranding || false,
      defaultLocale: organization.defaultLocale || DEFAULT_LOCALE,
      targetLocales: organization.targetLocales || [],
    };
  }
}
