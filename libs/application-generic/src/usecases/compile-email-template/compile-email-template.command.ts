import { IEmailBlock } from '@novu/dal';
import { LayoutId, MessageTemplateContentType } from '@novu/shared';
import { IsDefined, IsIn, IsOptional, IsString } from 'class-validator';

import { EnvironmentWithUserCommand } from '../../commands/project.command';
import type { TemplateRenderSource } from '../compile-template/compile-template.command';

export class CompileEmailTemplateCommand extends EnvironmentWithUserCommand {
  @IsDefined()
  content: string | IEmailBlock[];

  @IsString()
  contentType: MessageTemplateContentType;

  @IsDefined()
  payload: Record<string, unknown>;

  @IsString()
  subject: string;

  @IsOptional()
  @IsString()
  layoutId?: LayoutId | null;

  @IsString()
  @IsOptional()
  preheader?: string | null;

  @IsString()
  @IsOptional()
  senderName?: string | null;

  @IsString()
  @IsOptional()
  locale?: string;

  @IsIn(['preview', 'runtime'])
  source: TemplateRenderSource;
}
