import { EnvironmentCommand } from '@novu/application-generic';
import { AGENT_REPORTED_SETUP_STEPS, AGENT_SETUP_NOTE_MAX_LENGTH, AgentSetupStepEnum } from '@novu/shared';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReportAgentSetupStepCommand extends EnvironmentCommand {
  @IsIn([...AGENT_REPORTED_SETUP_STEPS])
  readonly step: AgentSetupStepEnum;

  @IsOptional()
  @IsString()
  @MaxLength(AGENT_SETUP_NOTE_MAX_LENGTH)
  readonly note?: string;
}
