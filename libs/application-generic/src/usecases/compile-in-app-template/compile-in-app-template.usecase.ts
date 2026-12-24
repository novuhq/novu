import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { CommunityOrganizationRepository, OrganizationEntity } from '@novu/dal';
import { IMessageButton } from '@novu/shared';
import type { i18n } from 'i18next';
import {
  CompileTemplate,
  CompileTemplateBase,
  CompileTemplateContext,
  HandlebarsDisabledException,
} from '../compile-template';
import { CompileInAppTemplateCommand } from './compile-in-app-template.command';

@Injectable()
export class CompileInAppTemplate extends CompileTemplateBase {
  constructor(
    private compileTemplate: CompileTemplate,
    protected communityOrganizationRepository: CommunityOrganizationRepository,
    protected moduleRef: ModuleRef
  ) {
    super(communityOrganizationRepository, moduleRef);
  }

  public async execute(
    command: CompileInAppTemplateCommand,
    // we need i18nInstance outside the command on order to avoid command serialization on it.
    i18nInstance?: i18n
  ) {
    const context: CompileTemplateContext = { organizationId: command.organizationId, source: command.source };
    await this.compileTemplate.assertAllowed(context);

    const organization = await this.getOrganization(command.organizationId);
    const payload = command.payload || {};

    let content = '';
    const ctaButtons: IMessageButton[] = [];
    let url;

    try {
      content = command.content
        ? await this.compileInAppTemplate(command.content, payload, organization, context, i18nInstance)
        : '';

      if (command.cta?.data?.url) {
        url = await this.compileInAppTemplate(command.cta?.data?.url, payload, organization, context, i18nInstance);
      }

      if (command.cta?.action?.buttons) {
        for (const action of command.cta.action.buttons) {
          const buttonContent = await this.compileInAppTemplate(
            action.content,
            payload,
            organization,
            context,
            i18nInstance
          );
          ctaButtons.push({ type: action.type, content: buttonContent });
        }
      }
    } catch (e: unknown) {
      if (e instanceof HandlebarsDisabledException) throw e;
      const message = e instanceof Error ? e.message : undefined;
      throw new BadRequestException(message || `In-App Message content could not be generated`);
    }

    return { content, ctaButtons, url };
  }

  private async compileInAppTemplate(
    content: string,
    payload: Record<string, unknown>,
    organization: OrganizationEntity | null,
    context: CompileTemplateContext,
    i18nInstance?: i18n
  ): Promise<string> {
    return await this.compileTemplate.execute(
      {
        context,
        template: content as string,
        data: {
          ...payload,
          branding: {
            logo: organization?.branding?.logo,
            color: organization?.branding?.color || '#f47373',
          },
        },
      },
      i18nInstance
    );
  }
}
