import { ApiPropertyOptional } from '@nestjs/swagger';
import { INBOX_THEME_FONT_FAMILY_MAX_LENGTH } from '@novu/shared';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReportInboxThemeRequestDto {
  /** The appearance variables of the Inbox by name, for example `{ colorPrimary: '#dd2450' }`. */
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  variables?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(INBOX_THEME_FONT_FAMILY_MAX_LENGTH)
  fontFamily?: string;
}
