import { AuditEventEntity, AuditEventRepository } from '@novu/dal';
import {
  ApiServiceLevelEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditSourceEnum,
  NOVU_ENCRYPTION_SUB_MASK,
} from '@novu/shared';
import { UserSession } from '@novu/testing';
import { expect } from 'chai';

const auditEventRepository = new AuditEventRepository();

/**
 * Turns audit logs on for every test of the calling `describe`: the flag, and an Enterprise organization for each
 * test's session. Returns the current test's session.
 */
export function useAuditedSession(): () => UserSession {
  const savedFlag = process.env.IS_AUDIT_LOGS_ENABLED;
  let session: UserSession;

  beforeEach(async () => {
    process.env.IS_AUDIT_LOGS_ENABLED = 'true';
    session = new UserSession();
    await session.initialize();
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.ENTERPRISE);
  });

  afterEach(() => {
    if (savedFlag === undefined) {
      delete process.env.IS_AUDIT_LOGS_ENABLED;
    } else {
      process.env.IS_AUDIT_LOGS_ENABLED = savedFlag;
    }
  });

  return () => session;
}

export function findAuditEvents(session: UserSession, action: AuditActionEnum): Promise<AuditEventEntity[]> {
  return auditEventRepository.find({ _organizationId: session.organization._id, action }, '*');
}

/**
 * The one event `action` recorded in the session's organization. Fails when there is none or more than one, and when
 * any value in it is something Novu encrypted, or one of `secrets`.
 */
export async function expectOneAuditEvent(
  session: UserSession,
  action: AuditActionEnum,
  secrets: string[] = []
): Promise<AuditEventEntity> {
  const events = await findAuditEvents(session, action);

  expect(events, `${action} events`).to.have.length(1);
  expectNoSecretValues(events[0], secrets);

  return events[0];
}

export async function expectNoAuditEvent(session: UserSession, action: AuditActionEnum): Promise<void> {
  expect(await findAuditEvents(session, action), `${action} events`).to.have.length(0);
}

/** Nothing Novu encrypted, and none of `secrets`, appears anywhere in the event. */
export function expectNoSecretValues(event: AuditEventEntity, secrets: string[] = []): void {
  const json = JSON.stringify(event);

  expect(json).not.to.include(NOVU_ENCRYPTION_SUB_MASK);

  for (const secret of secrets) {
    expect(json).not.to.include(secret);
  }
}

/** Made by the session's member in the dashboard. */
export function expectMemberFromDashboard(event: AuditEventEntity, session: UserSession): void {
  expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session.user._id });
  expect(event.source).to.equal(AuditSourceEnum.DASHBOARD);
}

/** The changed fields of an update, by their path; for a run of saves, its net change, as the read API shows it. */
export function changesByField(event: AuditEventEntity): Record<string, unknown> {
  const changes = event.saves?.length ? netChangeOfSaves(event.saves) : event.changes;

  return Object.fromEntries(changes.map((change) => [change.field, change]));
}

/** The API's build compiles this file too, so the enterprise package is loaded only when a run is read. */
function netChangeOfSaves(saves: NonNullable<AuditEventEntity['saves']>): AuditEventEntity['changes'] {
  // biome-ignore lint/style/noCommonJs: dynamic require keeps @novu/ee-audit-logs optional for OSS builds
  return require('@novu/ee-audit-logs').netChangeOf(saves);
}
