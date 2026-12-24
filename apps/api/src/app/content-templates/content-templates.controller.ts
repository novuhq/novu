import { BadRequestException, Body, Controller, ParseEnumPipe, Post } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { ApiExcludeController } from '@nestjs/swagger';
import {
  CompileEmailTemplate,
  CompileEmailTemplateCommand,
  CompileInAppTemplate,
  CompileInAppTemplateCommand,
  CompileStepTemplate,
  CompileStepTemplateCommand,
  createLegacyI18nInstance,
  NoCustomerData,
  PinoLogger,
} from '@novu/application-generic';
import { IEmailBlock, IMessageCTA, MessageTemplateContentType, UserSessionData } from '@novu/shared';
import { env } from '../../config/env';
import { RequireAuthentication } from '../auth/framework/auth.decorator';
import { TRANSLATIONS_SERVICE } from '../shared/constants';
import { UserSession } from '../shared/framework/user.decorator';
import { ParseEmailContentPipe } from './pipes/parse-email-content.pipe';

const EMAIL_CONTENT_TYPES: Record<MessageTemplateContentType, MessageTemplateContentType> = {
  editor: 'editor',
  customHtml: 'customHtml',
};

@Controller('/content-templates')
@RequireAuthentication()
@ApiExcludeController()
export class ContentTemplatesController {
  constructor(
    private compileEmailTemplateUsecase: CompileEmailTemplate,
    private compileInAppTemplate: CompileInAppTemplate,
    private compileStepTemplate: CompileStepTemplate,
    private moduleRef: ModuleRef,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @Post('/preview/email')
  @NoCustomerData('an email preview rendered from the template and payload the caller sent')
  public async previewEmail(
    @UserSession() user: UserSessionData,
    @Body('content', ParseEmailContentPipe) content: string | IEmailBlock[],
    @Body('contentType', new ParseEnumPipe(EMAIL_CONTENT_TYPES)) contentType: MessageTemplateContentType,
    @Body('payload') payload: Record<string, unknown>,
    @Body('subject') subject: string,
    @Body('layoutId') layoutId: string,
    @Body('locale') locale?: string
  ) {
    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileEmailTemplateUsecase.execute(
      CompileEmailTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        source: 'preview',
        content,
        contentType,
        payload,
        subject,
        layoutId,
        locale,
      }),
      i18nInstance
    );
  }

  @Post('/preview/in-app')
  @NoCustomerData('an in-app preview rendered from the template and payload the caller sent')
  public async previewInApp(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('cta') cta: IMessageCTA,
    @Body('locale') locale?: string
  ) {
    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileInAppTemplate.execute(
      CompileInAppTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        source: 'preview',
        content,
        payload,
        cta,
        locale,
      }),
      i18nInstance
    );
  }
  // TODO: refactor this to use params and single endpoint to manage all the channels
  @Post('/preview/sms')
  @NoCustomerData('an sms preview rendered from the template and payload the caller sent')
  public async previewSms(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('locale') locale?: string
  ) {
    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileStepTemplate.execute(
      CompileStepTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        source: 'preview',
        content,
        payload,
        locale,
      }),
      i18nInstance
    );
  }

  @Post('/preview/chat')
  @NoCustomerData('a chat preview rendered from the template and payload the caller sent')
  public async previewChat(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('locale') locale?: string
  ) {
    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileStepTemplate.execute(
      CompileStepTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        source: 'preview',
        content,
        payload,
        locale,
      }),
      i18nInstance
    );
  }

  @Post('/preview/push')
  @NoCustomerData('a push preview rendered from the template and payload the caller sent')
  public async previewPush(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('title') title: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('locale') locale?: string
  ) {
    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileStepTemplate.execute(
      CompileStepTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        source: 'preview',
        content,
        payload,
        locale,
        title,
      }),
      i18nInstance
    );
  }

  protected async initiateTranslations(environmentId: string, organizationId: string, locale: string | undefined) {
    try {
      if (env.NOVU_ENTERPRISE === 'true' || env.CI_EE_TEST) {
        if (!this.moduleRef.get(TRANSLATIONS_SERVICE, { strict: false })) {
          throw new BadRequestException('Translation module is not loaded');
        }
        const service = this.moduleRef.get(TRANSLATIONS_SERVICE, { strict: false });
        const { namespaces, resources, defaultLocale } = await service.getTranslationsList(
          environmentId,
          organizationId
        );
        return await createLegacyI18nInstance({
          resources,
          namespaces,
          locale: locale || 'en',
          fallbackLng: defaultLocale,
        });
      }
    } catch (e) {
      this.logger.error({ err: e }, `Unexpected error while importing enterprise modules`);
    }
  }
}
