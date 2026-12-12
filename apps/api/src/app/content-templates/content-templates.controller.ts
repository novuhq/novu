import { BadRequestException, Body, Controller, ForbiddenException, ParseEnumPipe, Post } from '@nestjs/common';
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
  FeatureFlagsService,
  PinoLogger,
} from '@novu/application-generic';
import {
  FeatureFlagsKeysEnum,
  IEmailBlock,
  IMessageCTA,
  MessageTemplateContentType,
  UserSessionData,
} from '@novu/shared';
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
    private featureFlagsService: FeatureFlagsService,
    private logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @Post('/preview/email')
  public async previewEmail(
    @UserSession() user: UserSessionData,
    @Body('content', ParseEmailContentPipe) content: string | IEmailBlock[],
    @Body('contentType', new ParseEnumPipe(EMAIL_CONTENT_TYPES)) contentType: MessageTemplateContentType,
    @Body('payload') payload: Record<string, unknown>,
    @Body('subject') subject: string,
    @Body('layoutId') layoutId: string,
    @Body('locale') locale?: string
  ) {
    await this.assertV1PreviewAllowed(user);

    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileEmailTemplateUsecase.execute(
      CompileEmailTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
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
  public async previewInApp(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('cta') cta: IMessageCTA,
    @Body('locale') locale?: string
  ) {
    await this.assertV1PreviewAllowed(user);

    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileInAppTemplate.execute(
      CompileInAppTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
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
  public async previewSms(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('locale') locale?: string
  ) {
    await this.assertV1PreviewAllowed(user);

    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileStepTemplate.execute(
      CompileStepTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        content,
        payload,
        locale,
      }),
      i18nInstance
    );
  }

  @Post('/preview/chat')
  public async previewChat(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('locale') locale?: string
  ) {
    await this.assertV1PreviewAllowed(user);

    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileStepTemplate.execute(
      CompileStepTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        content,
        payload,
        locale,
      }),
      i18nInstance
    );
  }

  @Post('/preview/push')
  public async previewPush(
    @UserSession() user: UserSessionData,
    @Body('content') content: string,
    @Body('title') title: string,
    @Body('payload') payload: Record<string, unknown>,
    @Body('locale') locale?: string
  ) {
    await this.assertV1PreviewAllowed(user);

    const i18nInstance = await this.initiateTranslations(user.environmentId, user.organizationId, locale);

    return this.compileStepTemplate.execute(
      CompileStepTemplateCommand.create({
        userId: user._id,
        organizationId: user.organizationId,
        environmentId: user.environmentId,
        content,
        payload,
        locale,
        title,
      }),
      i18nInstance
    );
  }

  private async assertV1PreviewAllowed(user: UserSessionData): Promise<void> {
    const isDisabled = await this.featureFlagsService.getFlag({
      key: FeatureFlagsKeysEnum.IS_V1_CONTENT_TEMPLATES_PREVIEW_DISABLED,
      defaultValue: false,
      organization: { _id: user.organizationId },
      environment: { _id: user.environmentId },
      user: { _id: user._id },
    });

    if (isDisabled) {
      throw new ForbiddenException('Legacy (v1) template previews are disabled for this organization');
    }
  }

  protected async initiateTranslations(environmentId: string, organizationId: string, locale: string | undefined) {
    try {
      if (process.env.NOVU_ENTERPRISE === 'true' || process.env.CI_EE_TEST === 'true') {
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
