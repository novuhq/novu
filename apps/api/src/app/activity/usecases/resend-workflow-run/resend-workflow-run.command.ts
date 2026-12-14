import { IsMongoId, IsString } from 'class-validator';
import { EnvironmentWithUserCommand } from '../../../shared/commands/project.command';

export class ResendWorkflowRunCommand extends EnvironmentWithUserCommand {
  @IsMongoId()
  workflowRunId: string;

  @IsString()
  requestId: string;
}
