import {
  ALL_PERMISSIONS,
  ApiServiceLevelEnum,
  type DataPrivacySettings,
  MemberRoleEnum,
  PermissionsEnum,
  ROLE_PERMISSIONS,
} from '@novu/shared';
import { UserSession } from '@novu/testing';

/*
 * Hide applies in Production to members who are neither Owners nor Admins, while Data privacy is on: Enterprise loaded,
 * the rollout flag, an Enterprise organization on Cloud and RBAC. These helpers set that up for the `*-hidden` E2E specs.
 */

const SETTINGS_PATH = '/v1/organizations/settings/data-privacy';

/** Data privacy is available: Enterprise loaded, the rollout flag and RBAC, on Cloud. */
const DATA_PRIVACY_ENV: Record<string, string> = {
  NOVU_ENTERPRISE: 'true',
  IS_DATA_PRIVACY_ENABLED: 'true',
  IS_RBAC_ENABLED: 'true',
};

export type HideOptions = Partial<Omit<DataPrivacySettings['hide'], 'enabled'>>;

/**
 * Makes Data privacy available for each test of the suite, with any other flags the suite needs, and puts the
 * process environment back after each test. Call it before the `beforeEach` that creates the session.
 */
export function useDataPrivacyEnv(flags: Record<string, string> = {}): void {
  const env = { ...DATA_PRIVACY_ENV, ...flags };
  let saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    saved = Object.fromEntries([...Object.keys(env), 'IS_SELF_HOSTED'].map((name) => [name, process.env[name]]));
    Object.assign(process.env, env);
    delete process.env.IS_SELF_HOSTED;
  });

  afterEach(() => {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  });
}

/**
 * A new organization on the Enterprise plan, in Production, with Hide on and the options given (all three checked
 * by default), signed in as the Owner who turned it on.
 */
export async function createSessionWithHide(hide: HideOptions = {}): Promise<UserSession> {
  const session = new UserSession();
  await session.initialize();
  await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
  await session.switchToProdEnvironment();
  await setHide(session, hide);

  return session;
}

/** Turns Hide on with the options given as the Owner, who stays signed in. */
export async function setHide(session: UserSession, hide: HideOptions): Promise<void> {
  await signInAsOwner(session);
  await session.testAgent
    .patch(SETTINGS_PATH)
    .send({ hide: { enabled: true, payload: 'all', messageContent: true, subscriber: true, ...hide } })
    .expect(200);
}

/** An Author as Clerk signs one in on Cloud, where the role also holds `org:settings:read`. */
export function signInAsAuthor(session: UserSession): Promise<void> {
  return session.updateEETokenClaims({
    org_role: MemberRoleEnum.AUTHOR,
    org_permissions: [...ROLE_PERMISSIONS[MemberRoleEnum.AUTHOR], PermissionsEnum.ORG_SETTINGS_READ],
  });
}

export function signInAsOwner(session: UserSession): Promise<void> {
  return session.updateEETokenClaims({ org_role: MemberRoleEnum.OWNER, org_permissions: ALL_PERMISSIONS });
}

/** The Authorization header of the current environment's secret key. */
export function apiKeyHeader(session: UserSession): string {
  return `ApiKey ${session.environment.apiKeys[0].key}`;
}
