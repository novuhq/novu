import { BaseCommand } from '@novu/application-generic';
import { CLI_USER_CODE_PATTERN } from '@novu/shared';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export class ApproveAgentDeviceSessionCommand extends BaseCommand {
  @IsString()
  @Matches(CLI_USER_CODE_PATTERN)
  readonly userCode: string;

  @IsString()
  @IsNotEmpty()
  readonly userId: string;

  @IsString()
  @IsNotEmpty()
  readonly organizationId: string;

  @IsOptional()
  @IsString()
  readonly userEmail?: string | null;

  @IsOptional()
  @IsString()
  readonly userFirstName?: string | null;

  @IsOptional()
  @IsString()
  readonly userLastName?: string | null;

  /** Set when Novu staff approve while impersonating the member, so the agent's changes are credited to them. */
  @IsOptional()
  @IsString()
  readonly impersonatorId?: string;
}
