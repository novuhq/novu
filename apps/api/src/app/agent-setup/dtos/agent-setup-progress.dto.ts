import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AGENT_REPORTED_SETUP_STEPS,
  AGENT_SETUP_NOTE_MAX_LENGTH,
  type AgentSetupProgress,
  AgentSetupStepEnum,
  type AgentSetupStepProgress,
  type AgentSetupStepStatus,
  type AgentSetupWorkflow,
} from '@novu/shared';
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReportAgentSetupStepRequestDto {
  @ApiProperty({ enum: AGENT_REPORTED_SETUP_STEPS, description: 'The step the agent finished.' })
  @IsIn([...AGENT_REPORTED_SETUP_STEPS])
  step: AgentSetupStepEnum;

  @ApiPropertyOptional({ type: String, description: 'What the agent says about the step, shown next to it.' })
  @IsOptional()
  @IsString()
  @MaxLength(AGENT_SETUP_NOTE_MAX_LENGTH)
  note?: string;
}

export class AgentSetupStepProgressDto implements AgentSetupStepProgress {
  @ApiProperty({ enum: AgentSetupStepEnum })
  id: AgentSetupStepEnum;

  @ApiProperty({ enum: ['completed', 'pending'] })
  status: AgentSetupStepStatus;

  @ApiPropertyOptional({ type: String })
  completedAt?: string;

  @ApiPropertyOptional({ type: String })
  note?: string;
}

export class AgentSetupWorkflowDto implements AgentSetupWorkflow {
  @ApiProperty({ type: String })
  workflowId: string;

  @ApiProperty({ type: String })
  name: string;
}

export class AgentSetupProgressResponseDto implements AgentSetupProgress {
  @ApiProperty({ type: [AgentSetupStepProgressDto] })
  steps: AgentSetupStepProgressDto[];

  @ApiPropertyOptional({ enum: AgentSetupStepEnum })
  currentStep?: AgentSetupStepEnum;

  @ApiProperty({ type: [AgentSetupWorkflowDto] })
  workflows: AgentSetupWorkflowDto[];

  @ApiPropertyOptional({ type: String })
  lastActivityAt?: string;
}
