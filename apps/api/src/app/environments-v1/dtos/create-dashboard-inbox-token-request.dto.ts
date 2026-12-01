import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsOptional, isTimeZone } from 'class-validator';

export class CreateDashboardInboxTokenRequestDto {
  @ApiPropertyOptional({
    type: String,
    description:
      "The browser's IANA timezone, saved on the dashboard user's subscriber when the token is exchanged. " +
      'A zone the server does not know is dropped, so the Inbox still opens.',
    example: 'Europe/Berlin',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' && isTimeZone(value) ? value : undefined))
  timezone?: string;
}
