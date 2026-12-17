import { MemberRoleEnum } from '../entities/organization/member.enum';
import type { AuditSourceEnum } from './audit-log';

export enum SignUpOriginEnum {
  WEB = 'web',
  CLI = 'cli',
  VERCEL = 'vercel',
}

export type UserSessionData = {
  _id: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  profilePicture?: string;
  organizationId: string;
  roles: MemberRoleEnum[];
  permissions: PermissionsEnum[];
  scheme:
    | ApiAuthSchemeEnum.BEARER
    | ApiAuthSchemeEnum.API_KEY
    | ApiAuthSchemeEnum.KEYLESS
    | ApiAuthSchemeEnum.OAUTH2
    | ApiAuthSchemeEnum.INTERNAL
    | ApiAuthSchemeEnum.AGENT;
  environmentId: string;
  /**
   * Set when Novu staff signed in as this member through Clerk's impersonation: the Clerk id of the person
   * really acting. The audit log shows their changes as Novu support.
   */
  impersonatorId?: string;
  /**
   * Set on an `Internal` session: the IP address and browser of the person's request the call was made for, and how
   * their change reached Novu when it isn't the Copilot's own, as the token names them. The audit log records these
   * instead of the address of Novu's own call.
   */
  auditOrigin?: AuditCallOrigin;
};

/** Where a person's request came from, as the audit log records it: their IP address and browser. */
export type AuditRequestOrigin = {
  ip?: string;
  userAgent?: string;
};

/** What a call Novu makes to itself tells the audit log about the person's change: where they asked from, and how. */
export type AuditCallOrigin = AuditRequestOrigin & {
  source?: AuditSourceEnum;
};

export enum ApiAuthSchemeEnum {
  BEARER = 'Bearer',
  API_KEY = 'ApiKey',
  KEYLESS = 'Keyless',
  OAUTH2 = 'OAuth2',
  /**
   * Short-lived service-to-service token (`Authorization: Internal <jwt>`) minted by Novu's own
   * backend (e.g. the Copilot) to call the API as an acting user. Enterprise only.
   */
  INTERNAL = 'Internal',
  /**
   * Short-lived token (`Authorization: Agent <jwt>`) a coding agent gets when a member approves its sign-in
   * from the CLI. It acts as that member in the organization's Development environment only, and only on
   * routes marked for it. Enterprise only.
   */
  AGENT = 'Agent',
}

/** `aud` claim every `Internal` scheme token must carry. */
export const INTERNAL_AUTH_AUDIENCE = 'novu-internal';

/** Maximum lifetime (`exp - iat`) of an `Internal` scheme token. */
export const INTERNAL_AUTH_TOKEN_TTL_SECONDS = 60;

/** `aud` claim every `Agent` scheme token must carry. */
export const AGENT_AUTH_AUDIENCE = 'novu-agent-setup';

/** Maximum lifetime (`exp - iat`) of an `Agent` scheme token: long enough for one setup run. */
export const AGENT_AUTH_TOKEN_TTL_SECONDS = 60 * 60;

export enum PassportStrategyEnum {
  JWT = 'jwt',
  JWT_CLERK = 'jwt-clerk',
  JWT_BETTER_AUTH = 'jwt-better-auth',
  HEADER_API_KEY = 'headerapikey',
  KEYLESS = 'keyless',
  OAUTH2_CLERK = 'oauth2-clerk',
  INTERNAL_JWT = 'internal-jwt',
  AGENT_JWT = 'agent-jwt',
}

export const NONE_AUTH_SCHEME = 'None';

export type AuthenticateContext = {
  invitationToken?: string;
  origin?: SignUpOriginEnum;
};

export enum PermissionsEnum {
  WORKFLOW_READ = 'org:workflow:read',
  WORKFLOW_WRITE = 'org:workflow:write',
  WEBHOOK_READ = 'org:webhook:read',
  WEBHOOK_WRITE = 'org:webhook:write',
  ENVIRONMENT_WRITE = 'org:environment:write',
  API_KEY_READ = 'org:apikey:read',
  API_KEY_WRITE = 'org:apikey:write',
  EVENT_WRITE = 'org:event:write',
  INTEGRATION_READ = 'org:integration:read',
  INTEGRATION_WRITE = 'org:integration:write',
  MESSAGE_READ = 'org:message:read',
  MESSAGE_WRITE = 'org:message:write',
  PARTNER_INTEGRATION_READ = 'org:partnerintegration:read',
  PARTNER_INTEGRATION_WRITE = 'org:partnerintegration:write',
  SUBSCRIBER_READ = 'org:subscriber:read',
  SUBSCRIBER_WRITE = 'org:subscriber:write',
  TOPIC_READ = 'org:topic:read',
  TOPIC_WRITE = 'org:topic:write',
  BILLING_WRITE = 'org:billing:write',
  ORG_METADATA_WRITE = 'org:metadata:write',
  NOTIFICATION_READ = 'org:notification:read',
  BRIDGE_WRITE = 'org:bridge:write',
  ORG_SETTINGS_WRITE = 'org:settings:write',
  ORG_SETTINGS_READ = 'org:settings:read',
  AGENT_READ = 'org:agent:read',
  AGENT_WRITE = 'org:agent:write',
}

export const ALL_PERMISSIONS = Object.values(PermissionsEnum);

export const ROLE_PERMISSIONS: Record<MemberRoleEnum, PermissionsEnum[]> = {
  [MemberRoleEnum.OWNER]: [
    PermissionsEnum.WORKFLOW_READ,
    PermissionsEnum.WORKFLOW_WRITE,
    PermissionsEnum.AGENT_READ,
    PermissionsEnum.AGENT_WRITE,
    PermissionsEnum.WEBHOOK_READ,
    PermissionsEnum.WEBHOOK_WRITE,
    PermissionsEnum.ENVIRONMENT_WRITE,
    PermissionsEnum.API_KEY_READ,
    PermissionsEnum.API_KEY_WRITE,
    PermissionsEnum.EVENT_WRITE,
    PermissionsEnum.INTEGRATION_READ,
    PermissionsEnum.INTEGRATION_WRITE,
    PermissionsEnum.MESSAGE_READ,
    PermissionsEnum.MESSAGE_WRITE,
    PermissionsEnum.PARTNER_INTEGRATION_READ,
    PermissionsEnum.PARTNER_INTEGRATION_WRITE,
    PermissionsEnum.SUBSCRIBER_READ,
    PermissionsEnum.SUBSCRIBER_WRITE,
    PermissionsEnum.TOPIC_READ,
    PermissionsEnum.TOPIC_WRITE,
    PermissionsEnum.BILLING_WRITE,
    PermissionsEnum.ORG_METADATA_WRITE,
    PermissionsEnum.NOTIFICATION_READ,
    PermissionsEnum.BRIDGE_WRITE,
    PermissionsEnum.ORG_SETTINGS_WRITE,
    PermissionsEnum.ORG_SETTINGS_READ,
  ],
  [MemberRoleEnum.ADMIN]: [
    PermissionsEnum.WORKFLOW_READ,
    PermissionsEnum.WORKFLOW_WRITE,
    PermissionsEnum.AGENT_READ,
    PermissionsEnum.AGENT_WRITE,
    PermissionsEnum.WEBHOOK_READ,
    PermissionsEnum.WEBHOOK_WRITE,
    PermissionsEnum.ENVIRONMENT_WRITE,
    PermissionsEnum.API_KEY_READ,
    PermissionsEnum.API_KEY_WRITE,
    PermissionsEnum.EVENT_WRITE,
    PermissionsEnum.INTEGRATION_READ,
    PermissionsEnum.INTEGRATION_WRITE,
    PermissionsEnum.MESSAGE_READ,
    PermissionsEnum.MESSAGE_WRITE,
    PermissionsEnum.PARTNER_INTEGRATION_READ,
    PermissionsEnum.PARTNER_INTEGRATION_WRITE,
    PermissionsEnum.SUBSCRIBER_READ,
    PermissionsEnum.SUBSCRIBER_WRITE,
    PermissionsEnum.TOPIC_READ,
    PermissionsEnum.TOPIC_WRITE,
    PermissionsEnum.ORG_METADATA_WRITE,
    PermissionsEnum.NOTIFICATION_READ,
    PermissionsEnum.BRIDGE_WRITE,
    PermissionsEnum.ORG_SETTINGS_WRITE,
    PermissionsEnum.ORG_SETTINGS_READ,
  ],
  [MemberRoleEnum.AUTHOR]: [
    PermissionsEnum.WORKFLOW_READ,
    PermissionsEnum.WORKFLOW_WRITE,
    PermissionsEnum.AGENT_READ,
    PermissionsEnum.AGENT_WRITE,
    PermissionsEnum.EVENT_WRITE,
    PermissionsEnum.INTEGRATION_READ,
    PermissionsEnum.INTEGRATION_WRITE,
    PermissionsEnum.MESSAGE_READ,
    PermissionsEnum.SUBSCRIBER_READ,
    PermissionsEnum.SUBSCRIBER_WRITE,
    PermissionsEnum.TOPIC_READ,
    PermissionsEnum.TOPIC_WRITE,
    PermissionsEnum.NOTIFICATION_READ,
    PermissionsEnum.BRIDGE_WRITE,
  ],
  [MemberRoleEnum.VIEWER]: [
    PermissionsEnum.WORKFLOW_READ,
    PermissionsEnum.AGENT_READ,
    PermissionsEnum.INTEGRATION_READ,
    PermissionsEnum.MESSAGE_READ,
    PermissionsEnum.SUBSCRIBER_READ,
    PermissionsEnum.TOPIC_READ,
    PermissionsEnum.NOTIFICATION_READ,
  ],
  [MemberRoleEnum.OSS_MEMBER]: [],
  [MemberRoleEnum.OSS_ADMIN]: [],
};

type UsedPermissions = (typeof ROLE_PERMISSIONS)[MemberRoleEnum][number];
type UnusedPermissions = Exclude<PermissionsEnum, UsedPermissions>;
type AssertAllPermissionsUsed = UnusedPermissions extends never ? true : `Missing permissions: ${UnusedPermissions}`;
// eslint-disable-next-line @typescript-eslint/no-unused-vars
const _assertAllPermissionsUsed: AssertAllPermissionsUsed = true;
