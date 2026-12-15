import { OrganizationEntity } from '@novu/dal';

export type OrganizationResponse = Omit<OrganizationEntity, 'dataPrivacySettings'>;

/**
 * The organization as the organization routes return it: without the partner integrations' access tokens, and without
 * the Data privacy settings, which are read from their own route, only while Data privacy is enabled. Typed without
 * the settings, so code that reads them through these use cases fails to compile instead of reading them as off.
 */
export function toOrganizationResponse(organization: OrganizationEntity): OrganizationResponse {
  const { dataPrivacySettings: _dataPrivacySettings, ...response } = organization;

  if (!response.partnerConfigurations?.length) {
    return response;
  }

  return {
    ...response,
    partnerConfigurations: response.partnerConfigurations.map(({ accessToken, ...configuration }) => configuration),
  } as OrganizationResponse;
}
