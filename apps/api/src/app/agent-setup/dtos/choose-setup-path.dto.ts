import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AGENT_SETUP_CODING_AGENT_PATTERN, AGENT_SETUP_PATHS, type AgentSetupPath } from '@novu/shared';
import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

export class ChooseSetupPathRequestDto {
  @ApiProperty({ enum: AGENT_SETUP_PATHS, description: 'How the user started the setup.' })
  @IsIn([...AGENT_SETUP_PATHS])
  path: AgentSetupPath;

  @ApiPropertyOptional({ type: String, description: 'The coding agent the dashboard opened the prompt in.' })
  @IsOptional()
  @IsString()
  @Matches(AGENT_SETUP_CODING_AGENT_PATTERN)
  codingAgent?: string;
}
