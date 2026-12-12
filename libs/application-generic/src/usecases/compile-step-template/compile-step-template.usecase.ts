import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { CommunityOrganizationRepository } from '@novu/dal';
import type { i18n } from 'i18next';
import {
  CompileTemplate,
  CompileTemplateBase,
  CompileTemplateContext,
  HandlebarsDisabledException,
} from '../compile-template';
import { CompileStepTemplateCommand } from './compile-step-template.command';

@Injectable()
export class CompileStepTemplate extends CompileTemplateBase {
  constructor(
    private compileTemplate: CompileTemplate,
    protected communityOrganizationRepository: CommunityOrganizationRepository,
    protected moduleRef: ModuleRef
  ) {
    super(communityOrganizationRepository, moduleRef);
  }

  public async execute(
    command: CompileStepTemplateCommand,
    // we need i18nInstance outside the command on order to avoid command serialization on it.
    i18nInstance?: i18n
  ) {
    const context: CompileTemplateContext = { organizationId: command.organizationId, source: command.source };
    await this.compileTemplate.assertAllowed(context);

    const payload = command.payload || {};

    let content = '';

    let title: string | undefined;

    try {
      content = await this.compileStepTemplate(command.content, payload, context, i18nInstance);

      if (command.title) {
        title = await this.compileStepTemplate(command.title, payload, context, i18nInstance);
      }
    } catch (e: unknown) {
      if (e instanceof HandlebarsDisabledException) throw e;
      const message = e instanceof Error ? e.message : undefined;
      throw new BadRequestException(message || `Compile step content failed to generate`);
    }

    return { content, title };
  }

  private async compileStepTemplate(
    content: string,
    payload: Record<string, unknown>,
    context: CompileTemplateContext,
    i18nInstance?: i18n
  ): Promise<string> {
    return await this.compileTemplate.execute(
      {
        context,
        template: content as string,
        data: {
          ...payload,
        },
      },
      i18nInstance
    );
  }
}
