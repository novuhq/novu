import { AuthenticatedCommand } from '@novu/application-generic';
import type { UserSessionData } from '@novu/shared';
import { IsBoolean, IsDefined, IsNotEmpty, IsOptional } from 'class-validator';

export class UpdateCopilotSettingsCommand extends AuthenticatedCommand {
  @IsNotEmpty()
  readonly organizationId: string;

  /** The member making the change, recorded by name when they turn Copilot on. */
  @IsDefined()
  readonly user: Pick<UserSessionData, 'firstName' | 'lastName' | 'email' | 'impersonatorId'>;

  @IsOptional()
  @IsBoolean()
  readonly dashboardEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  readonly slackEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  readonly editsEnabled?: boolean;
}
