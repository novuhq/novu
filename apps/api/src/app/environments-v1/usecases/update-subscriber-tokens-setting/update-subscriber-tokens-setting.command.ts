import { IsBoolean, IsOptional, IsString } from 'class-validator';
import { EnvironmentWithUserCommand } from '../../../shared/commands/project.command';

export class UpdateSubscriberTokensSettingCommand extends EnvironmentWithUserCommand {
  @IsBoolean()
  readonly required: boolean;

  /** Novu support, signed in as a member, may turn off a locked environment. */
  @IsBoolean()
  readonly canOverrideLock: boolean;

  /** Logged with the change; the decision reads only `canOverrideLock`. */
  @IsOptional()
  @IsString()
  readonly impersonatorId?: string;
}
