import { readFile } from 'node:fs/promises';
import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { CommunityOrganizationRepository, IEmailBlock } from '@novu/dal';
import { merge } from 'es-toolkit/compat';
import type { i18n } from 'i18next';
import { VerifyPayloadService } from '../../services';
import {
  CompileTemplate,
  CompileTemplateBase,
  CompileTemplateContext,
  HandlebarsDisabledException,
} from '../compile-template';
import { GetLayoutCommandV0, GetLayoutUseCaseV0, LayoutDtoV0 } from '../get-layout-v0';
import { GetNovuLayout } from '../get-novu-layout';
import { CompileEmailTemplateCommand } from './compile-email-template.command';

@Injectable()
export class CompileEmailTemplate extends CompileTemplateBase {
  constructor(
    private compileTemplate: CompileTemplate,
    protected communityOrganizationRepository: CommunityOrganizationRepository,
    private getLayoutUsecase: GetLayoutUseCaseV0,
    private getNovuLayoutUsecase: GetNovuLayout,
    protected moduleRef: ModuleRef
  ) {
    super(communityOrganizationRepository, moduleRef);
  }

  public async execute(
    command: CompileEmailTemplateCommand,
    // we need i18nInstance outside the command on order to avoid command serialization on it.
    i18nInstance?: i18n
  ) {
    const context: CompileTemplateContext = { organizationId: command.organizationId, source: command.source };
    await this.compileTemplate.assertAllowed(context);

    const verifyPayloadService = new VerifyPayloadService();
    const organization = await this.getOrganization(command.organizationId);

    const isEditorMode = command.contentType === 'editor';

    const { layout, layoutContent } = await this.loadLayout(command, isEditorMode);

    const layoutVariables = layout?.variables || [];
    const defaultPayload = verifyPayloadService.verifyPayload(layoutVariables, command.payload);

    let helperBlocksContent: string | null = null;
    if (isEditorMode) {
      helperBlocksContent = await this.loadTemplateContent('basic.handlebars');
    }

    const { content } = command;

    command.payload = merge({}, defaultPayload, command.payload);

    const payload = {
      ...command.payload,
      preheader: command.preheader,
      blocks: [],
      branding: {
        logo: organization.branding?.logo,
        color: organization.branding?.color || '#f47373',
      },
    };

    const { subject, preheader, senderName } = await this.renderHeaders(context, command, payload, i18nInstance);

    const customLayout = CompileEmailTemplate.addPreheader(layoutContent as string);

    if (isEditorMode) {
      for (const block of content as IEmailBlock[]) {
        if (typeof block !== 'object' || block === null) continue;
        block.content = await this.renderContent(context, block.content, payload, i18nInstance);
        block.url = await this.renderContent(context, block.url || '', payload, i18nInstance);
      }
    }

    const templateVariables = {
      ...payload,
      subject,
      preheader,
      body: '',
      blocks: isEditorMode ? content : [],
    };

    const body = await this.compileTemplate.execute(
      {
        context,
        template: !isEditorMode ? (content as string) : (helperBlocksContent as string),
        data: templateVariables,
      },
      i18nInstance
    );

    templateVariables.body = body as string;

    const html = customLayout
      ? await this.compileTemplate.execute(
          {
            context,
            template: customLayout,
            data: templateVariables,
          },
          i18nInstance
        )
      : body;

    return { html, content, subject, senderName };
  }

  private async loadLayout(
    command: CompileEmailTemplateCommand,
    isEditorMode: boolean
  ): Promise<{ layout: LayoutDtoV0 | null; layoutContent: string | null }> {
    if (command.layoutId) {
      const layout = await this.getLayoutUsecase.execute(
        GetLayoutCommandV0.create({
          layoutIdOrInternalId: command.layoutId,
          environmentId: command.environmentId,
          organizationId: command.organizationId,
        })
      );

      return { layout, layoutContent: layout.content };
    }

    if (isEditorMode) {
      return { layout: null, layoutContent: await this.getNovuLayoutUsecase.execute({}) };
    }

    return { layout: null, layoutContent: null };
  }

  private async renderHeaders(
    context: CompileTemplateContext,
    command: CompileEmailTemplateCommand,
    payload: Record<string, unknown>,
    i18nInstance?: i18n
  ): Promise<{ subject: string; preheader?: string | null; senderName?: string }> {
    try {
      const subject = await this.renderContent(context, command.subject, payload, i18nInstance);
      const preheader = command.preheader
        ? await this.renderContent(context, command.preheader, payload, i18nInstance)
        : command.preheader;
      const senderName = command.senderName
        ? await this.renderContent(context, command.senderName, payload, i18nInstance)
        : undefined;

      return { subject, preheader, senderName };
    } catch (e: unknown) {
      if (e instanceof HandlebarsDisabledException) throw e;
      const message = e instanceof Error ? e.message : undefined;
      throw new BadRequestException(message || `Email subject message content could not be generated`);
    }
  }

  private async renderContent(
    context: CompileTemplateContext,
    content: string,
    payload: Record<string, unknown>,
    i18nInstance?: i18n
  ) {
    const renderedContent = await this.compileTemplate.execute(
      {
        context,
        template: content,
        data: {
          ...payload,
        },
      },
      i18nInstance
    );

    return renderedContent?.trim() || '';
  }

  public static addPreheader(content: string): string {
    // "&nbsp;&zwnj;&nbsp;&zwnj;" is needed to spacing away the rest of the email from the preheader area in email clients
    return content?.replace(
      /<body\b[^<>]*?>/,
      `$&{{#if preheader}}
          <div style="display: none; max-height: 0px; overflow: hidden;">
            {{preheader}}
            &nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;
          </div>
        {{/if}}`
    );
  }

  private async loadTemplateContent(name: string) {
    const content = await readFile(`${__dirname}/templates/${name}`);

    return content.toString();
  }
}
