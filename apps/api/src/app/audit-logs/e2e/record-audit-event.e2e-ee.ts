import { AuditLogService, type AuditReport, runWithAuditRequest } from '@novu/application-generic';
import { AuditEventRepository } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  ApiServiceLevelEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  type UserSessionData,
} from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';

describe('Recording an audit event #novu-v2', () => {
  const auditEventRepository = new AuditEventRepository();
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

  function signedIn(): UserSessionData {
    return {
      _id: session.user._id,
      firstName: session.user.firstName,
      lastName: session.user.lastName ?? undefined,
      email: session.user.email,
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      roles: [],
      permissions: [],
      scheme: ApiAuthSchemeEnum.BEARER,
    };
  }

  function workflowRename(): AuditReport {
    return {
      action: AuditActionEnum.WORKFLOW_UPDATED,
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', name: 'Welcome email' },
      before: { name: 'Welcome' },
      after: { name: 'Welcome email' },
    };
  }

  /** Records `report` the way a change made in an API request is recorded: inside that request's context. */
  async function recordInRequest(report: AuditReport): Promise<void> {
    const request = { headers: { 'user-agent': 'Mozilla/5.0' }, user: signedIn(), authScheme: 'Bearer' };

    await runWithAuditRequest(
      request,
      () => '192.0.2.10',
      () => testServer.getService(AuditLogService).record(report)
    );
  }

  it('saves a change through the enterprise recorder, credited to the member signed in to the dashboard', async () => {
    await recordInRequest(workflowRename());

    const events = await auditEventRepository.find({ _organizationId: session.organization._id }, '*');

    expect(events).to.have.length(1);
    const [event] = events;
    const name = [session.user.firstName, session.user.lastName].filter(Boolean).join(' ');

    expect(event).to.deep.include({
      _environmentId: session.environment._id,
      environmentName: session.environment.name,
      action: AuditActionEnum.WORKFLOW_UPDATED,
      source: AuditSourceEnum.DASHBOARD,
      ip: '192.0.2.10',
      userAgent: 'Mozilla/5.0',
    });
    expect(event.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session.user._id, name });
    expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1' });
    expect(event.changes).to.deep.equal([{ field: 'name', before: 'Welcome', after: 'Welcome email' }]);
    expect(event.run?.saves).to.equal(1);
    expect(new Date(event.expireAt).getTime()).to.be.greaterThan(Date.now() + 360 * 24 * 60 * 60 * 1000);
  });

  it('merges the next save of the same workflow by the same member into that event', async () => {
    await recordInRequest(workflowRename());
    await recordInRequest({ ...workflowRename(), before: { name: 'Welcome email' }, after: { name: 'Hello' } });

    const events = await auditEventRepository.find({ _organizationId: session.organization._id }, '*');

    expect(events).to.have.length(1);
    expect(events[0].changes).to.deep.equal([{ field: 'name', before: 'Welcome', after: 'Hello' }]);
    expect(events[0].run?.saves).to.equal(2);
  });

  it('records nothing while the audit logs flag is off for the organization', async () => {
    process.env.IS_AUDIT_LOGS_ENABLED = 'false';

    await recordInRequest(workflowRename());

    expect(await auditEventRepository.count({ _organizationId: session.organization._id })).to.equal(0);
  });

  it('records nothing for an organization whose plan has no audit logs', async () => {
    await session.updateOrganizationServiceLevel(ApiServiceLevelEnum.BUSINESS);

    await recordInRequest(workflowRename());

    expect(await auditEventRepository.count({ _organizationId: session.organization._id })).to.equal(0);
  });
});
