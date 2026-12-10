import { ModuleRef } from '@nestjs/core';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { PinoLogger } from '../../logging';
import { AUDIT_LOG_RECORDER } from '../../utils/constants';
import { AuditLogService } from './audit-log.service';
import type { AuditReport, AuditScopedReport } from './audit-log.types';
import { runWithAuditRequest, runWithoutAuditRecording } from './audit-request-context';

const scopedReport: AuditScopedReport = {
  action: AuditActionEnum.WORKFLOW_CREATED,
  environmentId: 'env-1',
  resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', name: 'Welcome' },
};
const report: AuditReport = { ...scopedReport, organizationId: 'org-1' };

type RecorderStub = { record: sinon.SinonStub; isRecordedFor?: sinon.SinonStub };

describe('AuditLogService', () => {
  const savedEnv = { NOVU_ENTERPRISE: process.env.NOVU_ENTERPRISE, CI_EE_TEST: process.env.CI_EE_TEST };

  beforeEach(() => {
    process.env.NOVU_ENTERPRISE = 'true';
    delete process.env.CI_EE_TEST;
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  function build(recorder?: RecorderStub) {
    const get = recorder ? sinon.stub().returns(recorder) : sinon.stub().throws(new Error('Nest could not find'));
    const moduleRef = { get } as unknown as ModuleRef;
    const logger = { setContext: sinon.stub(), error: sinon.stub() } as unknown as PinoLogger & {
      error: sinon.SinonStub;
    };

    return { service: new AuditLogService(moduleRef, logger), get, logger };
  }

  function recorderFor(isRecorded: boolean | Error): RecorderStub {
    return {
      record: sinon.stub().resolves(),
      isRecordedFor: isRecorded instanceof Error ? sinon.stub().rejects(isRecorded) : sinon.stub().resolves(isRecorded),
    };
  }

  it('does nothing without Enterprise', async () => {
    process.env.NOVU_ENTERPRISE = 'false';
    const recorder = recorderFor(true);
    const { service, get } = build(recorder);

    await service.record(report);

    expect(get.called).to.equal(false);
    expect(recorder.record.called).to.equal(false);
  });

  it('hands the report and what the request tells to the enterprise recorder', async () => {
    const recorder = recorderFor(true);
    const { service, get } = build(recorder);

    await runWithAuditRequest(
      { headers: { 'user-agent': 'Mozilla/5.0' } },
      () => '203.0.113.42',
      () => service.record(report)
    );

    expect(get.calledWith(AUDIT_LOG_RECORDER, { strict: false })).to.equal(true);
    expect(recorder.record.calledOnce).to.equal(true);
    expect(recorder.record.firstCall.args[0]).to.deep.equal(report);
    expect(recorder.record.firstCall.args[1]).to.include({ ip: '203.0.113.42', userAgent: 'Mozilla/5.0' });
  });

  it('does nothing when the enterprise package is not loaded, and looks it up only once', async () => {
    const { service, get, logger } = build();

    await service.record(report);
    await service.record('org-1', () => scopedReport);

    expect(get.calledOnce).to.equal(true);
    expect(logger.error.called).to.equal(false);
  });

  it("builds a report only while the organization's changes are recorded, and fills in the organization", async () => {
    const off = recorderFor(false);
    const buildWhileOff = sinon.stub().returns(scopedReport);

    await build(off).service.record('org-1', buildWhileOff);

    expect(off.isRecordedFor?.calledOnceWith('org-1')).to.equal(true);
    expect(buildWhileOff.called).to.equal(false);
    expect(off.record.called).to.equal(false);

    const on = recorderFor(true);

    await build(on).service.record('org-1', async () => scopedReport);

    expect(on.record.calledOnce).to.equal(true);
    expect(on.record.firstCall.args[0]).to.deep.equal(report);
  });

  it('records nothing inside runWithoutAuditRecording, without asking or building', async () => {
    const recorder = recorderFor(true);
    const { service } = build(recorder);
    const buildReport = sinon.stub().returns(scopedReport);

    await runWithoutAuditRecording(() => service.record('org-1', buildReport));

    expect(recorder.isRecordedFor?.called).to.equal(false);
    expect(buildReport.called).to.equal(false);
    expect(recorder.record.called).to.equal(false);
  });

  it('logs a failure to build a report, never throws, and records nothing for a builder that returns nothing', async () => {
    const recorder = recorderFor(true);
    const { service, logger } = build(recorder);

    await service.record('org-1', () => {
      throw new Error('cannot decrypt');
    });
    await service.record('org-1', () => undefined);

    expect(recorder.record.called).to.equal(false);
    expect(logger.error.calledOnce).to.equal(true);
    expect(logger.error.firstCall.args[0]).to.include({ auditLogRecordingFailed: true, organizationId: 'org-1' });
  });

  it('reads through a scope only while recording', async () => {
    const read = sinon.stub().resolves({ name: 'Before' });

    const off = await build(recorderFor(false)).service.forOrganization('org-1');

    expect(off.isRecording).to.equal(false);
    expect(await off.read(read)).to.equal(undefined);
    expect(read.called).to.equal(false);

    const on = await build(recorderFor(true)).service.forOrganization('org-1');

    expect(on.isRecording).to.equal(true);
    expect(await on.read(read)).to.deep.equal({ name: 'Before' });
  });

  it('skips the event of a scope whose read failed, and logs the failure', async () => {
    const recorder = recorderFor(true);
    const { service, logger } = build(recorder);
    const audit = await service.forOrganization('org-1');

    const before = await audit.read(() => Promise.reject(new Error('Mongo is down')));
    await audit.record(scopedReport);

    expect(before).to.equal(undefined);
    expect(recorder.record.called).to.equal(false);
    expect(logger.error.calledOnce).to.equal(true);
    expect(logger.error.firstCall.args[0]).to.include({ auditLogRecordingFailed: true, organizationId: 'org-1' });
  });

  it('treats a failed check as not recording, and logs it', async () => {
    const { service, logger } = build(recorderFor(new Error('LaunchDarkly is down')));
    const audit = await service.forOrganization('org-1');

    expect(audit.isRecording).to.equal(false);
    expect(logger.error.calledOnce).to.equal(true);
  });

  it('logs a failed recording and never throws', async () => {
    const recorder = { record: sinon.stub().rejects(new Error('Mongo is down')) };
    const { service, logger } = build(recorder);

    await service.record(report);

    expect(logger.error.calledOnce).to.equal(true);
    expect(logger.error.firstCall.args[0]).to.include({ auditLogRecordingFailed: true, resourceId: 'wf-1' });
  });

  describe('for a change that must look its organizations up first', () => {
    function recorderRecordingIn(organizationIds: string[]) {
      return {
        record: sinon.stub().resolves(),
        isRecordedFor: sinon.stub().callsFake(async (id: string) => organizationIds.includes(id)),
      };
    }

    it('checks the flag for each organization found, once each, and keeps the ones that record', async () => {
      const recorder = recorderRecordingIn(['org-1', 'org-3']);
      const { service } = build(recorder);

      const logs = await service.forOrganizations(async () => ['org-1', 'org-2', 'org-3', 'org-1']);
      await Promise.all(logs.map((log) => log.record(scopedReport)));

      expect(recorder.isRecordedFor.getCalls().map((call) => call.args[0])).to.have.members([
        'org-1',
        'org-2',
        'org-3',
      ]);
      expect(logs).to.have.length(2);
      expect(recorder.record.getCalls().map((call) => call.args[0].organizationId)).to.have.members(['org-1', 'org-3']);
    });

    it('keys the logs that record by organization, for a change whose report differs per organization', async () => {
      const recorder = recorderRecordingIn(['org-1', 'org-3']);
      const { service } = build(recorder);

      const logs = await service.logsByOrganization(async () => ['org-1', 'org-2', 'org-3']);
      await logs.get('org-3')?.record(scopedReport);

      expect([...logs.keys()]).to.deep.equal(['org-1', 'org-3']);
      expect(recorder.record.calledOnce).to.equal(true);
      expect(recorder.record.firstCall.args[0].organizationId).to.equal('org-3');
    });

    it('looks nothing up without Enterprise', async () => {
      process.env.NOVU_ENTERPRISE = 'false';
      const findOrganizationIds = sinon.stub().resolves(['org-1']);
      const { service } = build(recorderRecordingIn(['org-1']));

      expect(await service.forOrganizations(findOrganizationIds)).to.deep.equal([]);
      expect(findOrganizationIds.called).to.equal(false);
    });

    it('logs a failed lookup, never throws, and records nothing', async () => {
      const { service, logger } = build(recorderRecordingIn(['org-1']));

      const logs = await service.forOrganizations(() => Promise.reject(new Error('Clerk is down')));

      expect(logs).to.deep.equal([]);
      expect(logger.error.calledOnce).to.equal(true);
      expect(logger.error.firstCall.args[0]).to.include({ auditLogRecordingFailed: true });
    });
  });
});
