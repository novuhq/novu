import { IsObject, IsOptional, IsString } from 'class-validator';
import { EnvironmentWithSubscriber } from '../../../shared/commands/project.command';

export class ReportInboxThemeCommand extends EnvironmentWithSubscriber {
  @IsOptional()
  @IsObject()
  readonly variables?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  readonly fontFamily?: string;
}
