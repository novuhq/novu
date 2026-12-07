import { decryptCredentials } from '@novu/application-generic';
import { IntegrationEntity } from '@novu/dal';
import { AuditResourceTypeEnum, CredentialsKeyEnum, IAuditEventResource, PushProviderIdEnum } from '@novu/shared';

type AuditedIntegration = Pick<
  IntegrationEntity,
  | '_id'
  | 'name'
  | 'identifier'
  | 'providerId'
  | '_environmentId'
  | 'active'
  | 'primary'
  | 'credentials'
  | 'configurations'
  | 'conditions'
  | 'rules'
>;

/** An integration in the audit log, named as the dashboard names it. */
export function integrationResource(integration: Pick<IntegrationEntity, '_id' | 'name' | 'identifier'>) {
  return {
    type: AuditResourceTypeEnum.INTEGRATION,
    id: integration._id,
    identifier: integration.identifier,
    name: integration.name,
  } satisfies IAuditEventResource;
}

/**
 * An integration as the audit log compares it. Credentials are decrypted, since each save encrypts them anew; the
 * recorder keeps no value of a secret, only that it changed.
 */
export function integrationAuditView(integration: AuditedIntegration) {
  return {
    name: integration.name,
    identifier: integration.identifier,
    environmentId: integration._environmentId,
    active: integration.active,
    primary: integration.primary,
    credentials: readCredentials(integration.credentials),
    configurations: integration.configurations,
    conditions: integration.conditions,
    rules: integration.rules,
  };
}

/**
 * The secrets of an integration beyond the encrypted credentials the recorder already knows: the ones the API also
 * masks (`maskSecretCredentials`, `maskSecretConfigurations`).
 */
export function integrationSecretFields(providerId: string): string[] {
  return [
    `credentials.${CredentialsKeyEnum.AccessKey}`,
    'configurations.inboundWebhookSigningKey',
    // Legacy FCM integrations keep the whole service account, private key included, in `user`.
    ...(providerId === PushProviderIdEnum.FCM ? [`credentials.${CredentialsKeyEnum.User}`] : []),
  ];
}

/** A credential that can't be decrypted stays as stored; its key still marks it secret, so no value is kept. */
function readCredentials(credentials: IntegrationEntity['credentials'] | undefined) {
  if (!credentials) {
    return undefined;
  }

  try {
    return decryptCredentials(credentials);
  } catch {
    return credentials;
  }
}
