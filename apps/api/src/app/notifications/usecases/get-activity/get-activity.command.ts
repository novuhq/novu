import { IsBoolean, IsDefined, IsMongoId } from 'class-validator';
import { EnvironmentWithUserCommand } from '../../../shared/commands/project.command';

export class GetActivityCommand extends EnvironmentWithUserCommand {
  @IsDefined()
  @IsMongoId()
  notificationId: string;

  /** Whether execution details keep their raw data, which can hold the provider's credentials. */
  @IsBoolean()
  includeRawTraces: boolean;
}
