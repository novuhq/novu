import { IsNotEmpty, IsString } from 'class-validator';
import { EnvironmentCommand } from '../../../shared/commands/project.command';

export class ListMailgunDomainsCommand extends EnvironmentCommand {
  @IsString()
  @IsNotEmpty()
  readonly apiKey: string;
}
