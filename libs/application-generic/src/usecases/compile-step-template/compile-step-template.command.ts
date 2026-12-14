import { IsDefined, IsIn, IsOptional, IsString } from 'class-validator';

import { EnvironmentWithUserCommand } from '../../commands/project.command';
import type { TemplateRenderSource } from '../compile-template/compile-template.command';

export class CompileStepTemplateCommand extends EnvironmentWithUserCommand {
  @IsDefined()
  content: string;

  @IsOptional()
  title?: string;

  @IsDefined()
  payload: Record<string, unknown>;

  @IsString()
  @IsOptional()
  locale?: string;

  @IsIn(['preview', 'runtime'])
  source: TemplateRenderSource;
}
