import { IntegrationEntity } from '@novu/dal';
import { ICredentials } from '@novu/shared';

/** What the factories read off an integration. The organization is only needed by providers that assume a role. */
export type FactoryIntegration = Pick<IntegrationEntity, 'credentials' | 'channel' | 'providerId' | 'configurations'> &
  Partial<Pick<IntegrationEntity, '_organizationId'>>;

/** What a handler needs to know about the integration beyond its credentials. */
export type HandlerContext = {
  /**
   * The integration's organization. SES and SNS send it as the external ID when they assume an IAM role, so a role
   * only works for the organization its trust policy names.
   */
  organizationId?: string;
  /** Asks AWS for a new role session instead of a kept one: for checking credentials, never for sends. */
  isFreshRoleSession?: boolean;
};

/**
 * How an SES or SNS integration authenticates: the IAM role Novu assumes, or its access key. The external ID is
 * never read from the credentials, which the customer writes.
 */
export function toAwsAuthConfig(credentials: ICredentials, context: HandlerContext = {}) {
  if (credentials.authMethod === 'iamRole') {
    return {
      roleArn: credentials.roleArn,
      externalId: context.organizationId,
      isFreshRoleSession: context.isFreshRoleSession,
    };
  }

  return { accessKeyId: credentials.apiKey, secretAccessKey: credentials.secretKey };
}
