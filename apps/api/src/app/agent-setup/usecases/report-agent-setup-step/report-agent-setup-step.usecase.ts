import { Injectable } from '@nestjs/common';
import type { AgentSetupProgress } from '@novu/shared';
import { AgentSetupReportsService } from '../../services/agent-setup-reports.service';
import { GetAgentSetupProgressCommand } from '../get-agent-setup-progress/get-agent-setup-progress.command';
import { GetAgentSetupProgress } from '../get-agent-setup-progress/get-agent-setup-progress.usecase';
import { ReportAgentSetupStepCommand } from './report-agent-setup-step.command';

/** Saves one step the agent finished, and answers with the whole progress so the agent knows its next step. */
@Injectable()
export class ReportAgentSetupStep {
  constructor(
    private readonly reports: AgentSetupReportsService,
    private readonly getProgress: GetAgentSetupProgress
  ) {}

  async execute(command: ReportAgentSetupStepCommand): Promise<AgentSetupProgress> {
    const scope = { organizationId: command.organizationId, environmentId: command.environmentId };

    await this.reports.report(scope, command.step, command.note, new Date());

    return this.getProgress.execute(GetAgentSetupProgressCommand.create(scope));
  }
}
