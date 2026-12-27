import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, Matches, MaxLength } from 'class-validator';

const SLACK_TIMESTAMP = /^\d+\.\d+$/;

export class SubscribeToThreadRequestDto {
  @ApiProperty({ description: 'The channel the message is in (Slack `channel`).', example: 'C0123456789' })
  @IsString()
  @Matches(/^[A-Z0-9]+$/, { message: 'channelId must be a Slack channel id' })
  @MaxLength(64)
  channelId: string;

  @ApiProperty({ description: 'The message to answer (Slack `ts`).', example: '1735290000.000100' })
  @IsString()
  @Matches(SLACK_TIMESTAMP, { message: 'messageId must be a Slack message timestamp' })
  @MaxLength(64)
  messageId: string;

  @ApiPropertyOptional({
    description: 'The thread the message is in (Slack `thread_ts`). Leave it out when the message starts the thread.',
  })
  @IsOptional()
  @IsString()
  @Matches(SLACK_TIMESTAMP, { message: 'threadId must be a Slack message timestamp' })
  @MaxLength(64)
  threadId?: string;

  @ApiPropertyOptional({
    description: 'The workspace the message is in (Slack `team_id`). Needed when the app is installed in several.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  workspaceId?: string;
}

export class SubscribeToThreadResponseDto {
  @ApiProperty({ description: 'The agent follows the thread, and the message is on its way to `onMessage`.' })
  subscribed: boolean;
}
