import { OrganizationEntity } from '@novu/dal';

/**
 * The organization as the organization routes return it: without the partner integrations' access tokens, and without
 * the Data privacy settings, which only Owners and Admins read, from their own route.
 */
export function toOrganizationResponse(organization: OrganizationEntity): OrganizationEntity {
  const { dataPrivacySettings: _dataPrivacySettings, ...response } = organization;

  if (!response.partnerConfigurations?.length) {
    return response;
  }

  return {
    ...response,
    partnerConfigurations: response.partnerConfigurations.map(({ accessToken, ...configuration }) => configuration),
  } as OrganizationEntity;
}
