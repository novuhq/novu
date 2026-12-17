import { Injectable } from '@nestjs/common';
import { InstrumentUsecase, PinoLogger, WorkflowRunCountRepository } from '@novu/application-generic';
import { NotificationTemplateRepository } from '@novu/dal';
import { WorkflowVolumeDataPointDto } from '../../dtos/get-charts.response.dto';
import { getWorkflowTriggerIdentifiers } from '../../shared/workflow-trigger-identifiers';
import { BuildWorkflowByVolumeChartCommand } from './build-workflow-by-volume-chart.command';

@Injectable()
export class BuildWorkflowByVolumeChart {
  constructor(
    private workflowRunCountRepository: WorkflowRunCountRepository,
    private notificationTemplateRepository: NotificationTemplateRepository,
    private logger: PinoLogger
  ) {
    this.logger.setContext(BuildWorkflowByVolumeChart.name);
  }

  @InstrumentUsecase()
  async execute(command: BuildWorkflowByVolumeChartCommand): Promise<WorkflowVolumeDataPointDto[]> {
    const { environmentId, organizationId, startDate, endDate, workflowIds } = command;

    const workflowIdentifiers = await getWorkflowTriggerIdentifiers(
      this.notificationTemplateRepository,
      environmentId,
      workflowIds
    );

    if (workflowIdentifiers?.length === 0) {
      return [];
    }

    const workflowVolumes = await this.workflowRunCountRepository.getWorkflowVolumeData(
      environmentId,
      organizationId,
      startDate,
      endDate,
      undefined,
      workflowIdentifiers
    );

    if (workflowVolumes.length === 0) {
      return [];
    }

    const triggerIdentifiers = workflowVolumes.map((row) => row.workflow_run_id);

    const templates = await this.notificationTemplateRepository.findByTriggerIdentifierBulk(
      environmentId,
      triggerIdentifiers,
      { select: ['name', 'triggers'] }
    );

    const nameByIdentifier = new Map<string, string>();
    for (const template of templates) {
      const identifier = template.triggers?.[0]?.identifier;
      if (identifier) {
        nameByIdentifier.set(identifier, template.name);
      }
    }

    return workflowVolumes.map((row) => ({
      workflowName: nameByIdentifier.get(row.workflow_run_id) ?? row.workflow_run_id,
      count: parseInt(row.count, 10),
    }));
  }
}
