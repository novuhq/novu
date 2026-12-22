import { AgentSetupStepEnum } from '@novu/shared';
import { expect } from 'chai';
import sinon from 'sinon';

import { AGENT_SETUP_REPORTS_TTL_SECONDS, AgentSetupReportsService } from './agent-setup-reports.service';

describe('AgentSetupReportsService', () => {
  const scope = { organizationId: 'org-1', environmentId: 'env-1' };
  const key = 'agent-setup-reports:org-1:env-1';

  function makeService(options: { stored?: string | null; cacheEnabled?: boolean } = {}) {
    const cacheService = {
      cacheEnabled: () => options.cacheEnabled ?? true,
      get: sinon.stub().resolves(options.stored ?? null),
      set: sinon.stub().resolves('OK'),
    };
    const logger = { setContext: sinon.stub(), warn: sinon.stub() };

    return { service: new AgentSetupReportsService(cacheService as any, logger as any), cacheService };
  }

  it('saves a step under the organization and the environment, for a day', async () => {
    const { service, cacheService } = makeService();
    const now = new Date('2026-12-20T10:00:00.000Z');

    const reports = await service.report(
      scope,
      AgentSetupStepEnum.EVENTS_FOUND,
      '  order-shipped, payment-failed ',
      now
    );

    expect(reports).to.deep.equal({
      steps: { 'events-found': { at: '2026-12-20T10:00:00.000Z', note: 'order-shipped, payment-failed' } },
      lastReportAt: '2026-12-20T10:00:00.000Z',
    });
    sinon.assert.calledOnceWithExactly(cacheService.set, key, JSON.stringify(reports), {
      ttl: AGENT_SETUP_REPORTS_TTL_SECONDS,
    });
  });

  it('keeps the first time and the other steps when a step is reported again', async () => {
    const stored = JSON.stringify({
      steps: {
        'signed-in': { at: '2026-12-20T09:00:00.000Z' },
        'events-found': { at: '2026-12-20T09:05:00.000Z', note: 'order-shipped' },
      },
      lastReportAt: '2026-12-20T09:05:00.000Z',
    });
    const { service } = makeService({ stored });

    const reports = await service.report(
      scope,
      AgentSetupStepEnum.EVENTS_FOUND,
      undefined,
      new Date('2026-12-20T09:30:00.000Z')
    );

    expect(reports.steps['signed-in']).to.deep.equal({ at: '2026-12-20T09:00:00.000Z' });
    expect(reports.steps['events-found']).to.deep.equal({ at: '2026-12-20T09:05:00.000Z', note: 'order-shipped' });
    expect(reports.lastReportAt).to.equal('2026-12-20T09:30:00.000Z');
  });

  it('reads nothing from a record it cannot parse, and drops steps the agent does not report', async () => {
    expect(await makeService({ stored: '{not json' }).service.get(scope)).to.deep.equal({ steps: {} });

    const stored = JSON.stringify({
      steps: { 'inbox-loaded': { at: '2026-12-20T09:00:00.000Z' }, 'signed-in': { at: 5 } },
    });
    expect(await makeService({ stored }).service.get(scope)).to.deep.equal({ steps: {} });
  });

  it('reads nothing without a cache, and fails a report it cannot save', async () => {
    const { service, cacheService } = makeService({ cacheEnabled: false });

    expect(await service.get(scope)).to.deep.equal({ steps: {} });
    sinon.assert.notCalled(cacheService.get);

    let error: any;
    await service.report(scope, AgentSetupStepEnum.SIGNED_IN, undefined, new Date()).catch((e) => {
      error = e;
    });
    expect(error?.getStatus()).to.equal(503);
    sinon.assert.notCalled(cacheService.set);
  });

  it('fails the report when the cache does not confirm the write', async () => {
    const { service, cacheService } = makeService();
    cacheService.set.resolves(null);

    let error: any;
    await service.report(scope, AgentSetupStepEnum.SIGNED_IN, undefined, new Date()).catch((e) => {
      error = e;
    });
    expect(error?.getStatus()).to.equal(503);
  });
});
