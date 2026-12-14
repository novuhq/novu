import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { DataPrivacyPayloadMode } from '@novu/shared';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsIn, IsOptional, IsString, ValidateNested } from 'class-validator';

const PAYLOAD_MODES: DataPrivacyPayloadMode[] = ['off', 'all', 'sensitive'];

export class DataPrivacyHideDto {
  @ApiProperty({ description: 'Hide masks customer data from Authors and Viewers in Production.' })
  enabled: boolean;

  @ApiProperty({
    enum: PAYLOAD_MODES,
    description: 'What Hide covers in payloads and step results: nothing, every field, or only the sensitive fields.',
  })
  payload: DataPrivacyPayloadMode;

  @ApiProperty({ description: 'Hide covers message content.' })
  messageContent: boolean;

  @ApiProperty({ description: 'Hide covers subscriber details, credentials included.' })
  subscriber: boolean;
}

export class DataPrivacyFilterDto {
  @ApiProperty({ description: 'Filter replaces the values of sensitive fields in what Novu keeps after delivery.' })
  enabled: boolean;
}

export class DataPrivacyUpdatedByDto {
  @ApiProperty()
  _userId: string;

  @ApiProperty({ description: 'The member’s name when they saved.' })
  name: string;
}

export class DataPrivacySettingsDto {
  @ApiProperty({ type: DataPrivacyHideDto })
  hide: DataPrivacyHideDto;

  @ApiProperty({ type: DataPrivacyFilterDto })
  filter: DataPrivacyFilterDto;

  @ApiProperty({ type: [String], description: 'Words matched against field names.' })
  sensitiveFields: string[];

  @ApiPropertyOptional({ type: DataPrivacyUpdatedByDto, description: 'The Owner or Admin who saved last.' })
  updatedBy?: DataPrivacyUpdatedByDto;

  @ApiPropertyOptional({ description: 'When they saved, as an ISO 8601 date.' })
  updatedAt?: string;

  @ApiProperty({ description: 'Whether RBAC is on. Hide and Filter can only be turned on with it.' })
  isRbacEnabled: boolean;
}

export class UpdateDataPrivacyHideDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ enum: PAYLOAD_MODES })
  @IsOptional()
  @IsIn(PAYLOAD_MODES)
  payload?: DataPrivacyPayloadMode;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  messageContent?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  subscriber?: boolean;
}

export class UpdateDataPrivacyFilterDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

/** Only the settings sent change. The word list is checked against the list rules when it is saved. */
export class UpdateDataPrivacySettingsDto {
  @ApiPropertyOptional({ type: UpdateDataPrivacyHideDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateDataPrivacyHideDto)
  hide?: UpdateDataPrivacyHideDto;

  @ApiPropertyOptional({ type: UpdateDataPrivacyFilterDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateDataPrivacyFilterDto)
  filter?: UpdateDataPrivacyFilterDto;

  @ApiPropertyOptional({ type: [String], description: 'The whole word list, replacing the saved one.' })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  sensitiveFields?: string[];
}

export class SensitiveFieldsDto {
  @ApiProperty({
    type: [String],
    description: 'The sensitive fields word list. Empty while Data privacy is unavailable or no setting uses the list.',
  })
  words: string[];
}
