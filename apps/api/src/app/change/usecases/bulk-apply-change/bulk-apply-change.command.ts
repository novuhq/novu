import { IsArray, IsDefined, IsMongoId } from 'class-validator';
import { EnvironmentWithUserCommand } from '../../../shared/commands/project.command';

export class BulkApplyChangeCommand extends EnvironmentWithUserCommand {
  @IsDefined()
  @IsArray()
  @IsMongoId({ each: true })
  changeIds: string[];
}
