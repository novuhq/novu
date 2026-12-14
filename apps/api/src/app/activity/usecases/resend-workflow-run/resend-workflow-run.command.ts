import { IsString } from 'class-validator';
import { EnvironmentWithUserCommand } from '../../../shared/commands/project.command';

export class ResendWorkflowRunCommand extends EnvironmentWithUserCommand {
  @IsString()
  workflowRunId: string;

  @IsString()
  requestId: string;
}
