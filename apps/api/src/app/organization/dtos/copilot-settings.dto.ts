import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';

export class CopilotEnabledByDto {
  @ApiProperty({ description: 'The admin’s name when they turned Copilot on.' })
  name: string;
}

export class CopilotSettingsDto {
  @ApiProperty({ description: 'Members can ask Copilot on dashboard pages. It acts with each member’s own role.' })
  dashboardEnabled: boolean;

  @ApiProperty({ description: 'Members can @mention the Novu Copilot in Slack channels where the app is installed.' })
  slackEnabled: boolean;

  @ApiProperty({ description: 'Copilot may change workflows, integrations and subscribers in Development.' })
  editsEnabled: boolean;

  @ApiPropertyOptional({
    type: CopilotEnabledByDto,
    description: 'The admin who turned Copilot on. Present while Copilot is on in the dashboard or in Slack.',
  })
  enabledBy?: CopilotEnabledByDto;

  @ApiPropertyOptional({
    description:
      'When the admin turned Copilot on, as an ISO 8601 date. Present while Copilot is on in the dashboard or in Slack.',
  })
  enabledAt?: string;
}

export class UpdateCopilotSettingsDto {
  @ApiPropertyOptional({ description: 'Members can ask Copilot on dashboard pages.' })
  @IsOptional()
  @IsBoolean()
  dashboardEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Members can @mention the Novu Copilot in Slack.' })
  @IsOptional()
  @IsBoolean()
  slackEnabled?: boolean;

  @ApiPropertyOptional({ description: 'Copilot may change workflows, integrations and subscribers in Development.' })
  @IsOptional()
  @IsBoolean()
  editsEnabled?: boolean;
}

export class CopilotAdminsDto {
  @ApiProperty({ description: 'How many Owners and Admins the organization has: the members who can turn Copilot on.' })
  count: number;
}

export class CopilotPreviousUseDto {
  @ApiProperty({ description: 'Whether the member chatted with the previous Copilot in the workflow editor.' })
  hasUsedPreviousCopilot: boolean;
}
