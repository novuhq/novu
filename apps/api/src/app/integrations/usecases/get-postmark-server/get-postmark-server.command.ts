import { IsNotEmpty, IsString } from 'class-validator';
import { EnvironmentCommand } from '../../../shared/commands/project.command';

export class GetPostmarkServerCommand extends EnvironmentCommand {
  @IsString()
  @IsNotEmpty()
  readonly apiKey: string;
}
