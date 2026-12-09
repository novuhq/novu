import { ICredentialsDto } from '@novu/shared';
import { IsMongoId, IsNotEmpty, IsObject, IsOptional } from 'class-validator';
import { EnvironmentCommand } from '../../../shared/commands/project.command';

export class TestIntegrationConnectionCommand extends EnvironmentCommand {
  @IsNotEmpty()
  @IsMongoId()
  readonly integrationId: string;

  /** Checked in place of the saved credentials, for a replacement that isn't saved yet. Masked values are ignored. */
  @IsOptional()
  @IsObject()
  readonly credentials?: ICredentialsDto;
}
