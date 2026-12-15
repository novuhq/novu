import { Injectable } from '@nestjs/common';
import { InstrumentUsecase, PinoLogger, WorkflowRunCountRepository } from '@novu/application-generic';
import { subDays } from 'date-fns';
import { WorkflowRunsMetricDataPointDto } from '../../dtos/get-charts.response.dto';
import { BuildWorkflowRunsMetricChartCommand } from './build-workflow-runs-metric-chart.command';

@Injectable()
export class BuildWorkflowRunsMetricChart {
  constructor(
    private workflowRunCountRepository: WorkflowRunCountRepository,
    private logger: PinoLogger
  ) {
    this.logger.setContext(BuildWorkflowRunsMetricChart.name);
  }

  /**
   * Totals come from the daily `workflow_run_count` buckets, so both periods are counted in whole UTC days.
   * Like the workflow runs trend chart, the totals are not filtered by workflow: the buckets are keyed by
   * trigger identifier, not by workflow id.
   */
  @InstrumentUsecase()
  async execute(command: BuildWorkflowRunsMetricChartCommand): Promise<WorkflowRunsMetricDataPointDto> {
    const { environmentId, organizationId, startDate, endDate } = command;

    // The previous period ends on the UTC day before the current one starts, so no day is counted twice.
    const periodDuration = endDate.getTime() - startDate.getTime();
    const previousEndDate = subDays(startDate, 1);
    const previousStartDate = new Date(previousEndDate.getTime() - periodDuration);

    const [currentPeriod, previousPeriod] = await Promise.all([
      this.workflowRunCountRepository.getTotalRunsCount(environmentId, organizationId, startDate, endDate),
      this.workflowRunCountRepository.getTotalRunsCount(
        environmentId,
        organizationId,
        previousStartDate,
        previousEndDate
      ),
    ]);

    return {
      currentPeriod,
      previousPeriod,
    };
  }
}
