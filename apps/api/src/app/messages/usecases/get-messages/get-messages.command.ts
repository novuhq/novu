import { ChannelTypeEnum } from '@novu/shared';
import { IsArray, IsEnum, IsNumber, IsOptional, IsString } from 'class-validator';
import { EnvironmentCommand } from '../../../shared/commands/project.command';

export class GetMessagesCommand extends EnvironmentCommand {
  @IsOptional()
  @IsString()
  subscriberId?: string;

  @IsOptional()
  @IsEnum(ChannelTypeEnum)
  channel?: ChannelTypeEnum;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  contextKeys?: string[];

  @IsNumber()
  page = 0;

  @IsNumber()
  limit = 10;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  transactionIds?: string[] | undefined;
}
