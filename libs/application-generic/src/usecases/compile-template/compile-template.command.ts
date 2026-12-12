import { IsDefined, IsObject } from 'class-validator';

import { BaseCommand } from '../../commands/base.command';

/**
 * Why a template is rendered: `preview` for dashboard previews and test sends, `runtime` for anything the
 * worker renders while executing a workflow. Each one is gated by its own feature flag.
 */
export type TemplateRenderSource = 'preview' | 'runtime';

export type CompileTemplateContext = {
  organizationId: string;
  source: TemplateRenderSource;
};

export class CompileTemplateCommand extends BaseCommand {
  @IsDefined()
  template: string;

  @IsObject()
  data: Record<string, unknown>;

  /** Required on every render so no Handlebars call can bypass the per-organization gate. */
  @IsDefined()
  context: CompileTemplateContext;
}
