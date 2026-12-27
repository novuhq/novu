import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AGENT_REPORTED_SETUP_STEPS,
  AGENT_SETUP_NOTE_MAX_LENGTH,
  type AgentSetupFirstNotification,
  type AgentSetupInbox,
  type AgentSetupProgress,
  AgentSetupStepEnum,
  type AgentSetupStepProgress,
  type AgentSetupStepStatus,
  type AgentSetupWorkflow,
  type InboxTheme,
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

export class InboxThemeDto implements InboxTheme {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'The appearance variables the app set, by name.',
  })
  variables?: InboxTheme['variables'];

  @ApiPropertyOptional({ type: String, description: 'The font family the Inbox inherits from the page.' })
  fontFamily?: string;
}

export class AgentSetupInboxDto implements AgentSetupInbox {
  @ApiPropertyOptional({ type: String, description: 'The subscriber the first notification goes to.' })
  subscriberId?: string;

  @ApiPropertyOptional({ type: String, description: 'The origin of the app that loaded the Inbox.' })
  origin?: string;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'The context the app gave the Inbox, by type.',
  })
  context?: Record<string, string>;

  @ApiPropertyOptional({ type: () => InboxThemeDto, description: 'The look of the Inbox, as the app reported it.' })
  theme?: InboxThemeDto;
}

export class AgentSetupFirstNotificationDto implements AgentSetupFirstNotification {
  @ApiPropertyOptional({ type: String })
  workflowId?: string;

  @ApiPropertyOptional({ type: String })
  subject?: string;

  @ApiPropertyOptional({ type: String })
  body?: string;

  @ApiProperty({ type: String })
  deliveredAt: string;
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

  @ApiPropertyOptional({ type: AgentSetupInboxDto })
  inbox?: AgentSetupInboxDto;

  @ApiPropertyOptional({ type: AgentSetupFirstNotificationDto })
  firstNotification?: AgentSetupFirstNotificationDto;
}
