import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BadRequestException } from '@nestjs/common';
import {
  AuditLogService,
  type AuditReport,
  CreateOrUpdateSubscriberUseCase,
  runWithAuditRequest,
} from '@novu/application-generic';
import { AuditEventRepository } from '@novu/dal';
import {
  ApiAuthSchemeEnum,
  ApiServiceLevelEnum,
  AuditActionEnum,
  AuditActorTypeEnum,
  AuditResourceTypeEnum,
  AuditSourceEnum,
  MemberRoleEnum,
  type UserSessionData,
} from '@novu/shared';
import { testServer, UserSession } from '@novu/testing';
import { expect } from 'chai';
import sinon from 'sinon';
import { changesByField } from './audit-e2e.helpers';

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
      profilePicture: 'https://img.example.com/emma.png',
      organizationId: session.organization._id,
      environmentId: session.environment._id,
      roles: [MemberRoleEnum.ADMIN],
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

  it('saves a change through the enterprise recorder, credited to the member signed in to the dashboard, with their role and photo', async () => {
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
    expect(event.actor).to.deep.include({
      type: AuditActorTypeEnum.MEMBER,
      id: session.user._id,
      name,
      role: MemberRoleEnum.ADMIN,
      imageUrl: 'https://img.example.com/emma.png',
    });
    expect(event.resource).to.deep.include({ type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1' });
    // A workflow save is kept in its run's row, with its own changes, time and origin.
    expect(event.changes).to.deep.equal([]);
    expect(event.saves).to.have.length(1);
    expect(event.saves?.[0]).to.deep.include({
      changes: [{ field: 'name', before: 'Welcome', after: 'Welcome email' }],
      ip: '192.0.2.10',
      userAgent: 'Mozilla/5.0',
    });
    expect(event.run?.saves).to.equal(1);
    expect(new Date(event.expireAt).getTime()).to.be.greaterThan(Date.now() + 360 * 24 * 60 * 60 * 1000);
  });

  it('merges the next save of the same workflow by the same member into that event', async () => {
    await recordInRequest(workflowRename());
    await recordInRequest({ ...workflowRename(), before: { name: 'Welcome email' }, after: { name: 'Hello' } });

    const events = await auditEventRepository.find({ _organizationId: session.organization._id }, '*');

    expect(events).to.have.length(1);
    expect(events[0].saves?.map((save) => save.changes)).to.deep.equal([
      [{ field: 'name', before: 'Welcome', after: 'Welcome email' }],
      [{ field: 'name', before: 'Welcome email', after: 'Hello' }],
    ]);
    expect(changesByField(events[0]).name).to.deep.equal({ field: 'name', before: 'Welcome', after: 'Hello' });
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

  describe('from a real API request', () => {
    let execute: sinon.SinonStub | undefined;

    afterEach(() => {
      execute?.restore();
      execute = undefined;
    });

    /**
     * Makes the create-subscriber route record a change, as the routes that change config will: a workflow update
     * named after the request's `subscriberId`. The route sits behind the body parsers, the guards and the audit
     * context middleware, so the facts the event gets are the ones a real request carries.
     */
    function recordFromCreateSubscriberRoute(
      hooks: { beforeRecording?: (id: string) => Promise<void>; afterRecording?: (id: string) => void } = {}
    ): void {
      execute = sinon.stub(CreateOrUpdateSubscriberUseCase.prototype, 'execute').callsFake(async (command) => {
        const id = command.subscriberId;
        await hooks.beforeRecording?.(id);
        await testServer.getService(AuditLogService).record({
          ...workflowRename(),
          resource: { type: AuditResourceTypeEnum.WORKFLOW, id, name: id },
        });
        hooks.afterRecording?.(id);

        throw new BadRequestException('Stopped by the audit log test');
      });
    }

    /**
     * A JSON request to the route from `ip` (in the headers Cloud and self-hosted trust) and `userAgent`. The body
     * follows the headers a moment later, as a slow or large upload does, so the request reaches the route only
     * after the body parser resumes it on a later socket event.
     */
    async function send(
      subscriberId: string,
      from: { ip: string; userAgent: string },
      authorization = session.token
    ): Promise<void> {
      const { port } = testServer.getHttpServer().address() as AddressInfo;
      const body = JSON.stringify({ subscriberId });
      const request = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/v2/subscribers',
        headers: {
          Authorization: authorization,
          'Novu-Environment-Id': session.environment._id,
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(body),
          'User-Agent': from.userAgent,
          'CF-Connecting-IP': from.ip,
          'X-Forwarded-For': from.ip,
        },
      });
      const responded = new Promise<void>((resolve, reject) => {
        request.on('response', (response) => {
          response.resume();
          response.on('end', resolve);
        });
        request.on('error', reject);
      });

      request.flushHeaders();
      await new Promise((resolve) => setTimeout(resolve, 50));
      request.end(body);

      await responded;
    }

    function eventFor(resourceId: string) {
      return auditEventRepository.findOne(
        { _organizationId: session.organization._id, 'resource.id': resourceId },
        '*'
      );
    }

    it('credits a JSON request to the member who sent it, with their IP and browser', async () => {
      recordFromCreateSubscriberRoute();

      await send('wf-http', { ip: '198.51.100.7', userAgent: 'audit-e2e/1.0' });

      const event = await eventFor('wf-http');

      expect(event?.actor).to.deep.include({ type: AuditActorTypeEnum.MEMBER, id: session.user._id });
      expect(event).to.deep.include({
        source: AuditSourceEnum.DASHBOARD,
        ip: '198.51.100.7',
        userAgent: 'audit-e2e/1.0',
      });
    });

    it('records an IPv4 address a header writes the IPv6 way as plain IPv4', async () => {
      recordFromCreateSubscriberRoute();

      await send('wf-mapped-ip', { ip: '::ffff:198.51.100.9', userAgent: 'audit-e2e/1.0' });

      expect((await eventFor('wf-mapped-ip'))?.ip).to.equal('198.51.100.9');
    });

    it('credits a request made with a secret key to the key, with the person who created it beside it', async () => {
      recordFromCreateSubscriberRoute();

      await send('wf-key', { ip: '198.51.100.8', userAgent: 'audit-e2e/1.0' }, `ApiKey ${session.apiKey}`);

      const event = await eventFor('wf-key');

      expect(event?.actor).to.deep.include({ type: AuditActorTypeEnum.SECRET_KEY, keyLast4: session.apiKey.slice(-4) });
      // The creator's name and email are looked up in Clerk, which this API can't reach; the recorder's spec covers it.
      expect(event?.actor.createdBy?.id).to.equal(session.user._id);
      expect(event?.source).to.equal(AuditSourceEnum.API);
    });

    it('keeps the facts of overlapping requests apart', async () => {
      const firstIsWaiting = deferred();
      const secondHasRecorded = deferred();
      // The first request waits inside its route until the second one has recorded, so their contexts overlap.
      recordFromCreateSubscriberRoute({
        beforeRecording: async (id) => {
          if (id === 'wf-first') {
            firstIsWaiting.resolve();
            await secondHasRecorded.promise;
          } else {
            await firstIsWaiting.promise;
          }
        },
        afterRecording: (id) => {
          if (id === 'wf-second') {
            secondHasRecorded.resolve();
          }
        },
      });

      await Promise.all([
        send('wf-first', { ip: '198.51.100.1', userAgent: 'audit-e2e/first' }),
        send('wf-second', { ip: '198.51.100.2', userAgent: 'audit-e2e/second' }),
      ]);

      expect(await eventFor('wf-first')).to.deep.include({ ip: '198.51.100.1', userAgent: 'audit-e2e/first' });
      expect(await eventFor('wf-second')).to.deep.include({ ip: '198.51.100.2', userAgent: 'audit-e2e/second' });
    });
  });
});

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });

  return { promise, resolve };
}
