import type { EnvironmentEntity, NotificationTemplateEntity, OrganizationEntity, PreferencesEntity } from '@novu/dal';
import {
  INTERNAL_AUTH_TOKEN_TTL_SECONDS,
  type MemberRoleEnum,
  type PermissionsEnum,
  type UserSessionData,
} from '@novu/shared';

const MS_PER_SECOND = 1000;
const THIRTY_SECONDS_MS = MS_PER_SECOND * 30;
const ONE_MINUTE_MS = MS_PER_SECOND * 60;
export enum InMemoryLRUCacheStore {
  WORKFLOW = 'workflow',
  ORGANIZATION = 'organization',
  ENVIRONMENT = 'environment',
  ENVIRONMENT_VARIABLES = 'environment-variables',
  API_KEY_USER = 'api-key-user',
  VALIDATOR = 'validator',
  ACTIVE_WORKFLOWS = 'active-workflows',
  WORKFLOW_PREFERENCES = 'workflow-preferences',
  INTERNAL_AUTH_MEMBERSHIP = 'internal-auth-membership',
  SUBSCRIBER_TOKENS_REQUIRED = 'subscriber-tokens-required',
}

export interface InternalAuthMembership {
  role: MemberRoleEnum;
  permissions: PermissionsEnum[];
}

export type WorkflowCacheData = NotificationTemplateEntity | null;
export type OrganizationCacheData = OrganizationEntity | null;
export type EnvironmentCacheData = EnvironmentEntity | null;
export type EnvironmentVariablesCacheData = Record<string, string>;
export type ApiKeyUserCacheData = UserSessionData | null;
export type ActiveWorkflowsCacheData = NotificationTemplateEntity[];
export type WorkflowPreferencesCacheData = [PreferencesEntity | null, PreferencesEntity | null];
export type InternalAuthMembershipCacheData = InternalAuthMembership | null;

export type CacheStoreDataTypeMap = {
  [InMemoryLRUCacheStore.WORKFLOW]: WorkflowCacheData;
  [InMemoryLRUCacheStore.ORGANIZATION]: OrganizationCacheData;
  [InMemoryLRUCacheStore.ENVIRONMENT]: EnvironmentCacheData;
  [InMemoryLRUCacheStore.ENVIRONMENT_VARIABLES]: EnvironmentVariablesCacheData;
  [InMemoryLRUCacheStore.API_KEY_USER]: ApiKeyUserCacheData;
  [InMemoryLRUCacheStore.VALIDATOR]: unknown;
  [InMemoryLRUCacheStore.ACTIVE_WORKFLOWS]: ActiveWorkflowsCacheData;
  [InMemoryLRUCacheStore.WORKFLOW_PREFERENCES]: WorkflowPreferencesCacheData;
  [InMemoryLRUCacheStore.INTERNAL_AUTH_MEMBERSHIP]: InternalAuthMembershipCacheData;
  [InMemoryLRUCacheStore.SUBSCRIBER_TOKENS_REQUIRED]: boolean;
};

export type StoreConfig = {
  max: number;
  ttl: number;
  featureFlagComponent: string;
  skipFeatureFlag?: boolean;
};

export const STORE_CONFIGS: Record<InMemoryLRUCacheStore, StoreConfig> = {
  [InMemoryLRUCacheStore.WORKFLOW]: {
    max: 1000,
    ttl: THIRTY_SECONDS_MS,
    featureFlagComponent: 'workflow',
  },
  [InMemoryLRUCacheStore.ORGANIZATION]: {
    max: 500,
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'organization',
  },
  [InMemoryLRUCacheStore.ENVIRONMENT]: {
    max: 500,
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'environment',
  },
  [InMemoryLRUCacheStore.ENVIRONMENT_VARIABLES]: {
    max: 500,
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'environment',
  },
  [InMemoryLRUCacheStore.API_KEY_USER]: {
    max: 1000,
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'api-key-user',
  },
  [InMemoryLRUCacheStore.VALIDATOR]: {
    max: 5000,
    // Key deletions only invalidate the local instance, so other instances must expire within a minute.
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'validator',
    skipFeatureFlag: true,
  },
  [InMemoryLRUCacheStore.ACTIVE_WORKFLOWS]: {
    max: 300,
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'active-workflows',
  },
  [InMemoryLRUCacheStore.WORKFLOW_PREFERENCES]: {
    max: 1000,
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'workflow-preferences',
  },
  [InMemoryLRUCacheStore.INTERNAL_AUTH_MEMBERSHIP]: {
    max: 1000,
    // A membership revoked in Clerk must stop authorizing internal calls within a minute and within one token lifetime.
    ttl: Math.min(ONE_MINUTE_MS, INTERNAL_AUTH_TOKEN_TTL_SECONDS * MS_PER_SECOND),
    featureFlagComponent: 'internal-auth-membership',
  },
  [InMemoryLRUCacheStore.SUBSCRIBER_TOKENS_REQUIRED]: {
    max: 5000,
    // Read on every subscriber request while the flag is on; invalidation is local, so other instances catch up within a minute.
    ttl: ONE_MINUTE_MS,
    featureFlagComponent: 'subscriber-tokens-required',
    skipFeatureFlag: true,
  },
};
