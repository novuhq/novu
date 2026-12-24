import { IsArray, IsNotEmpty, IsOptional, IsString } from 'class-validator';

import { EnvironmentWithUserCommand } from '../../../../shared/commands/project.command';

export class UpdateAgentIntegrationCommand extends EnvironmentWithUserCommand {
  @IsString()
  @IsNotEmpty()
  agentIdentifier: string;

  @IsString()
  @IsNotEmpty()
  agentIntegrationId: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  integrationIdentifier?: string;

  /** Replaces the forwarded platform event types; `undefined` leaves them unchanged. */
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  platformEventsForward?: string[];
}
