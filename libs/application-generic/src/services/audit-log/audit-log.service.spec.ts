import { ModuleRef } from '@nestjs/core';
import { AuditActionEnum, AuditResourceTypeEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';
import { PinoLogger } from '../../logging';
import { AUDIT_LOG_RECORDER } from '../../utils/constants';
import { AuditLogService } from './audit-log.service';
import type { AuditReport } from './audit-log.types';
import { runWithAuditRequest } from './audit-request-context';

const report: AuditReport = {
  action: AuditActionEnum.WORKFLOW_CREATED,
  organizationId: 'org-1',
  environmentId: 'env-1',
  resource: { type: AuditResourceTypeEnum.WORKFLOW, id: 'wf-1', name: 'Welcome' },
};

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

  function build(recorder?: { record: sinon.SinonStub }) {
    const get = recorder ? sinon.stub().returns(recorder) : sinon.stub().throws(new Error('Nest could not find'));
    const moduleRef = { get } as unknown as ModuleRef;
    const logger = { setContext: sinon.stub(), error: sinon.stub() } as unknown as PinoLogger & {
      error: sinon.SinonStub;
    };

    return { service: new AuditLogService(moduleRef, logger), get, logger };
  }

  it('does nothing without Enterprise', async () => {
    process.env.NOVU_ENTERPRISE = 'false';
    const recorder = { record: sinon.stub().resolves() };
    const { service, get } = build(recorder);

    await service.record(report);

    expect(get.called).to.equal(false);
    expect(recorder.record.called).to.equal(false);
  });

  it('hands the report and what the request tells to the enterprise recorder', async () => {
    const recorder = { record: sinon.stub().resolves() };
    const { service, get } = build(recorder);

    await runWithAuditRequest(
      { headers: { 'user-agent': 'Mozilla/5.0' } },
      () => '203.0.113.42',
      () => service.record(report)
    );

    expect(get.calledOnceWith(AUDIT_LOG_RECORDER, { strict: false })).to.equal(true);
    expect(recorder.record.calledOnce).to.equal(true);
    expect(recorder.record.firstCall.args[0]).to.equal(report);
    expect(recorder.record.firstCall.args[1]).to.include({ ip: '203.0.113.42', userAgent: 'Mozilla/5.0' });
  });

  it('does nothing when the enterprise package is not loaded, and looks it up only once', async () => {
    const { service, get, logger } = build();

    await service.record(report);
    await service.record(report);

    expect(get.calledOnce).to.equal(true);
    expect(logger.error.called).to.equal(false);
  });

  it('logs a failed recording and never throws', async () => {
    const recorder = { record: sinon.stub().rejects(new Error('Mongo is down')) };
    const { service, logger } = build(recorder);

    await service.record(report);

    expect(logger.error.calledOnce).to.equal(true);
    expect(logger.error.firstCall.args[0]).to.include({ auditLogRecordingFailed: true, resourceId: 'wf-1' });
  });
});
