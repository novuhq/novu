import { ApiPropertyOptional } from '@nestjs/swagger';
import { DASHBOARD_SUBSCRIBER_IDENTITIES, type DashboardSubscriberIdentity } from '@novu/shared';
import { Transform } from 'class-transformer';
import { IsIn, IsOptional, isTimeZone } from 'class-validator';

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

  @ApiPropertyOptional({
    enum: DASHBOARD_SUBSCRIBER_IDENTITIES,
    description: 'Which subscriber of the session user to sign: the user, or their Web Chat tester.',
    default: 'user',
  })
  @IsOptional()
  @IsIn(DASHBOARD_SUBSCRIBER_IDENTITIES)
  identity?: DashboardSubscriberIdentity;
}
