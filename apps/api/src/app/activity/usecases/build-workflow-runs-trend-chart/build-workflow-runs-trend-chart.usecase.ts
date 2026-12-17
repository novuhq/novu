import { Injectable } from '@nestjs/common';
import { InstrumentUsecase, PinoLogger, WorkflowRunCountRepository } from '@novu/application-generic';
import { NotificationTemplateRepository } from '@novu/dal';
import { WorkflowRunsTrendDataPointDto } from '../../dtos/get-charts.response.dto';
import { getWorkflowTriggerIdentifiers } from '../../shared/workflow-trigger-identifiers';
import { BuildWorkflowRunsTrendChartCommand } from './build-workflow-runs-trend-chart.command';

@Injectable()
export class BuildWorkflowRunsTrendChart {
  constructor(
    private workflowRunCountRepository: WorkflowRunCountRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private logger: PinoLogger
  ) {
    this.logger.setContext(BuildWorkflowRunsTrendChart.name);
  }

  @InstrumentUsecase()
  async execute(command: BuildWorkflowRunsTrendChartCommand): Promise<WorkflowRunsTrendDataPointDto[]> {
    const { environmentId, organizationId, startDate, endDate, workflowIds } = command;

    const workflowIdentifiers = await getWorkflowTriggerIdentifiers(
      this.notificationTemplateRepository,
      environmentId,
      workflowIds
    );

    const workflowRuns =
      workflowIdentifiers?.length === 0
        ? []
        : await this.workflowRunCountRepository.getWorkflowRunsTrendData(
            environmentId,
            organizationId,
            startDate,
            endDate,
            workflowIdentifiers
          );

    const dataByDate = new Map<string, WorkflowRunsTrendDataPointDto>();

    const currentDate = new Date(startDate);
    while (currentDate <= endDate) {
      const dateKey = currentDate.toISOString().split('T')[0];
      dataByDate.set(dateKey, {
        timestamp: dateKey,
        processing: 0,
        completed: 0,
        error: 0,
      });
      currentDate.setDate(currentDate.getDate() + 1);
    }

    for (const workflowRun of workflowRuns) {
      const existingDataPoint = dataByDate.get(workflowRun.date);
      if (existingDataPoint) {
        const count = parseInt(workflowRun.count, 10);
        const updatedDataPoint = { ...existingDataPoint };

        switch (workflowRun.event_type) {
          case 'workflow_run_status_processing':
            updatedDataPoint.processing += count;
            break;
          case 'workflow_run_status_completed':
            updatedDataPoint.completed += count;
            break;
          case 'workflow_run_status_error':
            updatedDataPoint.error += count;
            break;
        }

        dataByDate.set(workflowRun.date, updatedDataPoint);
      }
    }

    return Array.from(dataByDate.values());
  }
}
