import { Injectable } from '@nestjs/common';
import { InstrumentUsecase, PinoLogger, WorkflowRunCountRepository } from '@novu/application-generic';
import { WorkflowRunsMetricDataPointDto } from '../../dtos/get-charts.response.dto';
import { BuildWorkflowRunsMetricChartCommand } from './build-workflow-runs-metric-chart.command';

const DAY_MS = 24 * 60 * 60 * 1000;

function startOfUtcDay(date: Date): number {
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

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

    // Both periods are whole UTC days of the same length; the previous one ends the day before the current one starts.
    const currentDayCount = (startOfUtcDay(endDate) - startOfUtcDay(startDate)) / DAY_MS + 1;
    const previousEndDate = new Date(startOfUtcDay(startDate) - DAY_MS);
    const previousStartDate = new Date(previousEndDate.getTime() - (currentDayCount - 1) * DAY_MS);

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
