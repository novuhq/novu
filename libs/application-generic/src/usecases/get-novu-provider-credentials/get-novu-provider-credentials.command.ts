import { ChannelTypeEnum } from '@novu/shared';
import { IsBoolean, IsEnum, IsOptional, IsString } from 'class-validator';

import { EnvironmentWithUserCommand } from '../../commands/project.command';

export class GetNovuProviderCredentialsCommand extends EnvironmentWithUserCommand {
  @IsEnum(ChannelTypeEnum)
  channelType: ChannelTypeEnum;

  @IsString()
  providerId: string;

  @IsOptional()
  @IsString()
  recipientEmail?: string;

  @IsOptional()
  @IsBoolean()
  requireRecipientMatch?: boolean;

  /**
   * Set to false only when the credentials are not used to send a message (e.g. the
   * Slack OAuth handshake). Every send must take a unit of the monthly quota.
   */
  @IsOptional()
  @IsBoolean()
  reserveQuota?: boolean;
}
