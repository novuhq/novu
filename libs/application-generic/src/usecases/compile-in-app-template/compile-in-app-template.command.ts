import { IMessageCTA } from '@novu/shared';
import { IsDefined, IsIn, IsOptional, IsString } from 'class-validator';

import { EnvironmentWithUserCommand } from '../../commands/project.command';
import type { TemplateRenderSource } from '../compile-template/compile-template.command';

export class CompileInAppTemplateCommand extends EnvironmentWithUserCommand {
  @IsOptional()
  content?: string;

  @IsDefined()
  payload: Record<string, unknown>;

  @IsOptional()
  cta?: IMessageCTA;

  @IsString()
  @IsOptional()
  locale?: string;

  @IsIn(['preview', 'runtime'])
  source: TemplateRenderSource;
}
