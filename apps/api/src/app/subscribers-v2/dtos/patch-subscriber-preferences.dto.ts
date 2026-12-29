import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ApiContextPayload, IsValidContextPayload, parseSlugId } from '@novu/application-generic';
import { ContextPayload, IPreferenceChannels } from '@novu/shared';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsOptional, ValidateNested } from 'class-validator';
import { ScheduleDto } from '../../shared/dtos/schedule';

export class PatchPreferenceChannelsDto implements IPreferenceChannels {
  @ApiProperty({ description: 'Email channel preference' })
  @IsOptional()
  @IsBoolean()
  email?: boolean;

  @ApiProperty({ description: 'SMS channel preference' })
  @IsOptional()
  @IsBoolean()
  sms?: boolean;

  @ApiProperty({ description: 'In-app channel preference' })
  @IsOptional()
  @IsBoolean()
  in_app?: boolean;

  @ApiProperty({ description: 'Push channel preference' })
  @IsOptional()
  @IsBoolean()
  push?: boolean;

  @ApiProperty({ description: 'Chat channel preference' })
  @IsOptional()
  @IsBoolean()
  chat?: boolean;

  @ApiProperty({ description: 'Tool channel preference' })
  @IsOptional()
  @IsBoolean()
  tool?: boolean;
}

/** Copies only the known channels: a request keeps unknown fields, which must not reach the preferences command. */
export function pickPreferenceChannels(channels?: PatchPreferenceChannelsDto): IPreferenceChannels {
  return {
    email: channels?.email,
    sms: channels?.sms,
    in_app: channels?.in_app,
    push: channels?.push,
    chat: channels?.chat,
    tool: channels?.tool,
  };
}

export class PatchSubscriberPreferencesDto {
  @ApiPropertyOptional({ description: 'Channel-specific preference settings', type: PatchPreferenceChannelsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => PatchPreferenceChannelsDto)
  channels?: PatchPreferenceChannelsDto;

  @ApiProperty({
    description:
      'Workflow internal _id, identifier or slug. If provided, update workflow specific preferences, otherwise update global preferences',
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) => parseSlugId(value))
  workflowId?: string;

  @ApiPropertyOptional({ description: 'Subscriber schedule', type: ScheduleDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduleDto)
  schedule?: ScheduleDto;

  @ApiContextPayload()
  @IsOptional()
  @IsValidContextPayload({ maxCount: 5 })
  context?: ContextPayload;
}
