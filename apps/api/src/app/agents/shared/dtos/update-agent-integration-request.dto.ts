import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AGENT_PLATFORM_EVENT_TYPE_MAX_LENGTH, AGENT_PLATFORM_EVENTS_MAX_ENTRIES } from '@novu/shared';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsNotEmpty, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

export class AgentIntegrationPlatformEventsDto {
  @ApiProperty({
    description:
      'Platform-native event types forwarded to the agent bridge as `onPlatformEvent` (e.g. Slack `link_shared`), ' +
      'or `["*"]` for every event Novu does not handle. An empty list forwards nothing.',
    type: [String],
    example: ['link_shared'],
  })
  @IsArray()
  @ArrayMaxSize(AGENT_PLATFORM_EVENTS_MAX_ENTRIES)
  @IsString({ each: true })
  @MaxLength(AGENT_PLATFORM_EVENT_TYPE_MAX_LENGTH, { each: true })
  forward: string[];
}

export class UpdateAgentIntegrationRequestDto {
  @ApiPropertyOptional({
    description: 'The integration identifier this link should point to (not the internal document _id).',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  integrationIdentifier?: string;

  @ApiPropertyOptional({
    type: AgentIntegrationPlatformEventsDto,
    description:
      'Platform events Novu does not handle that are forwarded to the agent bridge. Available for agents connected ' +
      'through your own app.',
  })
  @IsOptional()
  @ValidateNested()
  @Type(() => AgentIntegrationPlatformEventsDto)
  platformEvents?: AgentIntegrationPlatformEventsDto;
}
