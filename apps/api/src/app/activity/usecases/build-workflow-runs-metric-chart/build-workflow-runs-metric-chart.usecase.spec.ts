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

  it('ends the previous period on the UTC day before the current period starts', async () => {
    await usecase.execute(
      Object.assign(new BuildWorkflowRunsMetricChartCommand(), {
        ...baseCommand,
        startDate: new Date('2026-01-08T15:30:00.000Z'),
      })
    );

    const [, , previousStart, previousEnd] = workflowRunCountRepositoryMock.getTotalRunsCount.secondCall.args;
    expect(previousEnd.toISOString().split('T')[0]).to.equal('2026-01-07');
    expect(previousStart.getTime()).to.be.lessThan(previousEnd.getTime());
  });

  it('ignores the workflow filter, like the workflow runs trend chart', async () => {
    await usecase.execute(
      Object.assign(new BuildWorkflowRunsMetricChartCommand(), { ...baseCommand, workflowIds: ['workflow-id'] })
    );

    expect(workflowRunCountRepositoryMock.getTotalRunsCount.firstCall.args).to.have.length(4);
  });
});
