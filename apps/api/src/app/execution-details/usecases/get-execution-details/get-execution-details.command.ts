import { EnvironmentWithUserCommand } from '@novu/application-generic';
import { IsBoolean, IsDefined } from 'class-validator';

export class GetExecutionDetailsCommand extends EnvironmentWithUserCommand {
  @IsDefined()
  notificationId: string;

  @IsDefined()
  subscriberId: string;

  /** Whether execution details keep their raw data, which can hold the provider's credentials. */
  @IsBoolean()
  includeRawTraces: boolean;
}
