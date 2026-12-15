import { expect } from 'chai';
import { restore, stub } from 'sinon';
import { BuildWorkflowRunsMetricChartCommand } from './build-workflow-runs-metric-chart.command';
import { BuildWorkflowRunsMetricChart } from './build-workflow-runs-metric-chart.usecase';

describe('BuildWorkflowRunsMetricChart', () => {
  const baseCommand = {
    environmentId: 'environment-id',
    organizationId: 'organization-id',
    startDate: new Date('2026-01-08T00:00:00.000Z'),
    endDate: new Date('2026-01-14T23:59:59.999Z'),
  };

  let workflowRunCountRepositoryMock;
  let usecase: BuildWorkflowRunsMetricChart;

  beforeEach(() => {
    workflowRunCountRepositoryMock = {
      getTotalRunsCount: stub(),
    };
    workflowRunCountRepositoryMock.getTotalRunsCount.onFirstCall().resolves(120);
    workflowRunCountRepositoryMock.getTotalRunsCount.onSecondCall().resolves(80);

    usecase = new BuildWorkflowRunsMetricChart(workflowRunCountRepositoryMock, { setContext: stub() } as never);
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
    ]);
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

  it('ignores the workflow filter, like the workflow runs trend chart', async () => {
    await usecase.execute(
      Object.assign(new BuildWorkflowRunsMetricChartCommand(), { ...baseCommand, workflowIds: ['workflow-id'] })
    );

    expect(workflowRunCountRepositoryMock.getTotalRunsCount.firstCall.args).to.have.length(4);
  });
});
