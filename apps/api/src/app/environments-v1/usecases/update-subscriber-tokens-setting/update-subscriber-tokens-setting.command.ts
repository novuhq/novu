import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { EnvironmentWithUserCommand } from '../../../shared/commands/project.command';

export class UpdateSubscriberTokensSettingCommand extends EnvironmentWithUserCommand {
  @IsBoolean()
  readonly required: boolean;

  /** Set when Novu staff act as the member: only they can turn off an environment locked to tokens. */
  @IsOptional()
  @IsString()
  readonly impersonatorId?: string;
}
