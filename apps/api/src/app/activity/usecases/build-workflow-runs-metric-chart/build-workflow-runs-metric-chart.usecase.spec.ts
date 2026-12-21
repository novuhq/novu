import { expect } from 'chai';
import { restore, stub } from 'sinon';
import { BuildWorkflowRunsMetricChartCommand } from './build-workflow-runs-metric-chart.command';
import { BuildWorkflowRunsMetricChart } from './build-workflow-runs-metric-chart.usecase';

const WORKFLOW_ID = '6b2214275c9f20e0711477ae';

describe('BuildWorkflowRunsMetricChart', () => {
  const baseCommand = {
    environmentId: 'environment-id',
    organizationId: 'organization-id',
    startDate: new Date('2026-01-08T00:00:00.000Z'),
    endDate: new Date('2026-01-14T23:59:59.999Z'),
  };

  let workflowRunCountRepositoryMock;
  let notificationTemplateRepositoryMock;
  let usecase: BuildWorkflowRunsMetricChart;

  beforeEach(() => {
    workflowRunCountRepositoryMock = {
      getTotalRunsCount: stub(),
    };
    workflowRunCountRepositoryMock.getTotalRunsCount.onFirstCall().resolves(120);
    workflowRunCountRepositoryMock.getTotalRunsCount.onSecondCall().resolves(80);

    notificationTemplateRepositoryMock = {
      findTriggersByIdsWithDeleted: stub().resolves([{ triggers: [{ identifier: 'welcome-email' }] }]),
    };

    usecase = new BuildWorkflowRunsMetricChart(
      workflowRunCountRepositoryMock,
      notificationTemplateRepositoryMock as never,
      { setContext: stub() } as never
    );
  });

  afterEach(() => {
    restore();
  });

  it('returns the current and previous period totals from workflow_run_count', async () => {
    const result = await usecase.execute(Object.assign(new BuildWorkflowRunsMetricChartCommand(), baseCommand));

    expect(result).to.deep.equal({ currentPeriod: 120, previousPeriod: 80 });
    expect(workflowRunCountRepositoryMock.getTotalRunsCount.callCount).to.equal(2);
    expect(workflowRunCountRepositoryMock.getTotalRunsCount.firstCall.args).to.deep.equal([
      'environment-id',
      'organization-id',
      baseCommand.startDate,
      baseCommand.endDate,
      undefined,
    ]);
    expect(notificationTemplateRepositoryMock.findTriggersByIdsWithDeleted.called).to.equal(false);
  });

  async function previousPeriodDays(startDate: string, endDate: string) {
    await usecase.execute(
      Object.assign(new BuildWorkflowRunsMetricChartCommand(), {
        ...baseCommand,
        startDate: new Date(startDate),
        endDate: new Date(endDate),
      })
    );

    const [, , previousStart, previousEnd] = workflowRunCountRepositoryMock.getTotalRunsCount.secondCall.args;

    return [previousStart.toISOString().split('T')[0], previousEnd.toISOString().split('T')[0]];
  }

  it('compares a whole-day range with the same number of days before it', async () => {
    expect(await previousPeriodDays('2026-01-08T00:00:00.000Z', '2026-01-14T23:59:59.999Z')).to.deep.equal([
      '2026-01-01',
      '2026-01-07',
    ]);
  });

  it('counts every UTC day a partial-day range touches', async () => {
    // Jan 8 to Jan 15 touches eight UTC days, so the previous period is the eight days before it.
    expect(await previousPeriodDays('2026-01-08T15:30:00.000Z', '2026-01-15T09:00:00.000Z')).to.deep.equal([
      '2025-12-31',
      '2026-01-07',
    ]);
  });

  it('compares a single day with the day before it', async () => {
    expect(await previousPeriodDays('2026-03-01T00:00:00.000Z', '2026-03-01T18:00:00.000Z')).to.deep.equal([
      '2026-02-28',
      '2026-02-28',
    ]);
  });

  it("counts only the filtered workflows' runs, by trigger identifier, in both periods", async () => {
    const result = await usecase.execute(
      Object.assign(new BuildWorkflowRunsMetricChartCommand(), { ...baseCommand, workflowIds: [WORKFLOW_ID] })
    );

    expect(result).to.deep.equal({ currentPeriod: 120, previousPeriod: 80 });
    expect(notificationTemplateRepositoryMock.findTriggersByIdsWithDeleted.firstCall.args).to.deep.equal([
      'environment-id',
      [WORKFLOW_ID],
    ]);
    expect(workflowRunCountRepositoryMock.getTotalRunsCount.firstCall.args[4]).to.deep.equal(['welcome-email']);
    expect(workflowRunCountRepositoryMock.getTotalRunsCount.secondCall.args[4]).to.deep.equal(['welcome-email']);
  });

  it('returns zero for both periods when no workflow of the environment matches the filter', async () => {
    notificationTemplateRepositoryMock.findTriggersByIdsWithDeleted.resolves([]);

    const result = await usecase.execute(
      Object.assign(new BuildWorkflowRunsMetricChartCommand(), { ...baseCommand, workflowIds: [WORKFLOW_ID] })
    );

    expect(result).to.deep.equal({ currentPeriod: 0, previousPeriod: 0 });
    expect(workflowRunCountRepositoryMock.getTotalRunsCount.called).to.equal(false);
  });

  it('returns zero for a workflow filter of ids that are not workflow ids, without querying', async () => {
    const result = await usecase.execute(
      Object.assign(new BuildWorkflowRunsMetricChartCommand(), { ...baseCommand, workflowIds: ['not-an-id'] })
    );

    expect(result).to.deep.equal({ currentPeriod: 0, previousPeriod: 0 });
    expect(notificationTemplateRepositoryMock.findTriggersByIdsWithDeleted.called).to.equal(false);
    expect(workflowRunCountRepositoryMock.getTotalRunsCount.called).to.equal(false);
  });
});
