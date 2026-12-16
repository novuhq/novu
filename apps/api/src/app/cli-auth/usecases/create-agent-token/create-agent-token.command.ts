import { BaseCommand } from '@novu/application-generic';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CreateAgentTokenCommand extends BaseCommand {
  @IsString()
  @IsNotEmpty()
  readonly userId: string;

  @IsString()
  @IsNotEmpty()
  readonly organizationId: string;

  /** Set when Novu staff ask while impersonating the member, so the agent's changes are credited to them. */
  @IsOptional()
  @IsString()
  readonly impersonatorId?: string;
}
