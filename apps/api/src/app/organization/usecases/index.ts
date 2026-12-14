import { PinoLogger } from '@novu/application-generic';
import { isBetterAuthEnabled, isClerkEnabled } from '@novu/shared';
import { CreateOrganization } from './create-organization/create-organization.usecase';
import { SyncExternalOrganization } from './create-organization/sync-external-organization/sync-external-organization.usecase';
import { BrandRetrievalService } from './enrich-organization-brand/brand-retrieval.service';
import { EnrichOrganizationBrand } from './enrich-organization-brand/enrich-organization-brand.usecase';
import { GetCopilotAdmins } from './get-copilot-admins/get-copilot-admins.usecase';
import { GetCopilotPreviousUse } from './get-copilot-previous-use/get-copilot-previous-use.usecase';
import { GetCopilotSettings } from './get-copilot-settings/get-copilot-settings.usecase';
import { GetDataPrivacySettings } from './get-data-privacy-settings/get-data-privacy-settings.usecase';
import { GetMyOrganization } from './get-my-organization/get-my-organization.usecase';
import { GetOrganization } from './get-organization/get-organization.usecase';
import { GetOrganizationSettings } from './get-organization-settings/get-organization-settings.usecase';
import { GetOrganizations } from './get-organizations/get-organizations.usecase';
import { GetSensitiveFields } from './get-sensitive-fields/get-sensitive-fields.usecase';
import { AddMember } from './membership/add-member/add-member.usecase';
import { GetMembers } from './membership/get-members/get-members.usecase';
import { RenameOrganization } from './rename-organization/rename-organization.usecase';
import { UpdateBrandingDetails } from './update-branding-details/update-branding-details.usecase';
import { UpdateCopilotSettings } from './update-copilot-settings/update-copilot-settings.usecase';
import { UpdateDataPrivacySettings } from './update-data-privacy-settings/update-data-privacy-settings.usecase';
import { UpdateOrganizationSettings } from './update-organization-settings/update-organization-settings.usecase';

// TODO: move ee.organization.controller.ts to EE package
function getEnterpriseUsecases() {
  if (isClerkEnabled() || isBetterAuthEnabled()) {
    return [
      {
        provide: 'SyncOrganizationUsecase',
        useClass: SyncExternalOrganization,
      },
    ];
  }

  return [];
}

const brandRetrievalService = {
  provide: BrandRetrievalService,
  useFactory: async (logger: PinoLogger): Promise<BrandRetrievalService> => {
    const instance = new BrandRetrievalService(logger);
    await instance.initialize();

    return instance;
  },
  inject: [PinoLogger],
};

export const USE_CASES = [
  AddMember,
  CreateOrganization,
  brandRetrievalService,
  EnrichOrganizationBrand,
  {
    provide: 'EnrichOrganizationBrand',
    useExisting: EnrichOrganizationBrand,
  },
  GetOrganization,
  GetMembers,
  UpdateBrandingDetails,
  GetOrganizations,
  GetMyOrganization,
  RenameOrganization,
  GetOrganizationSettings,
  UpdateOrganizationSettings,
  GetCopilotSettings,
  UpdateCopilotSettings,
  GetCopilotAdmins,
  GetCopilotPreviousUse,
  GetDataPrivacySettings,
  UpdateDataPrivacySettings,
  GetSensitiveFields,
  ...getEnterpriseUsecases(),
];
