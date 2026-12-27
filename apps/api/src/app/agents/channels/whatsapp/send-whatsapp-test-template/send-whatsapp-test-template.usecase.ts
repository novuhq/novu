import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { decryptCredentials, InstrumentUsecase, PinoLogger } from '@novu/application-generic';
import { AgentIntegrationRepository, AgentRepository, IntegrationRepository, SubscriberRepository } from '@novu/dal';
import { ChatProviderIdEnum, type ICredentials } from '@novu/shared';

import {
  debugAccessToken,
  extractMetaError,
  type MetaErrorSummary,
  sendWhatsAppTemplate,
} from '../../../../integrations/usecases/whatsapp/whatsapp-graph-api.utils';
import { normalizePhoneForMeta } from '../../../shared/util/phone-normalization';
import { recipientNotAllowedMessage } from '../../../shared/util/recipient-not-allowed-message';
import { SendWhatsAppTestTemplateCommand } from './send-whatsapp-test-template.command';

const MANUAL_TEST_TEMPLATE = 'hello_world';
const EMBEDDED_TEST_TEMPLATE = 'sample_order_confirmation';
const TEMPLATE_LANGUAGE = 'en_US';

const META_DEV_CONSOLE_URL_BASE = 'https://developers.facebook.com/apps';

type TestTemplateSend = {
  templateName: string;
  languageCode: string;
  bodyParameters?: string[];
};

function resolveTestTemplateSend(
  credentials: ICredentials,
  subscriber: { firstName?: string | null }
): TestTemplateSend {
  if (credentials.isNovuManaged === true) {
    const recipientName =
      typeof subscriber.firstName === 'string' && subscriber.firstName.trim() ? subscriber.firstName.trim() : 'Novu';

    return {
      templateName: EMBEDDED_TEST_TEMPLATE,
      languageCode: TEMPLATE_LANGUAGE,
      bodyParameters: [recipientName, 'TEST-001'],
    };
  }

  return {
    templateName: MANUAL_TEST_TEMPLATE,
    languageCode: TEMPLATE_LANGUAGE,
  };
}

export type SendWhatsAppTestTemplateError = {
  code:
    | 'missing_credentials'
    | 'recipient_not_allowed'
    | 'token_expired'
    | 'template_unavailable'
    | 'invalid_recipient'
    | 'rate_limited'
    | 'meta_rejected'
    | 'unknown';
  message: string;
  /**
   * Optional Meta dev-console URL the dashboard can render as a button to
   * shortcut the user to the page where they can take corrective action
   * (e.g. add a verified test recipient when the app is still in dev mode).
   */
  helpUrl?: string;
};

export interface SendWhatsAppTestTemplateResult {
  success: boolean;
  messageId?: string;
  error?: SendWhatsAppTestTemplateError;
}

@Injectable()
export class SendWhatsAppTestTemplate {
  constructor(
    private readonly agentRepository: AgentRepository,
    private readonly integrationRepository: IntegrationRepository,
    private readonly agentIntegrationRepository: AgentIntegrationRepository,
    private readonly subscriberRepository: SubscriberRepository,
    private readonly logger: PinoLogger
  ) {
    this.logger.setContext(this.constructor.name);
  }

  @InstrumentUsecase()
  async execute(command: SendWhatsAppTestTemplateCommand): Promise<SendWhatsAppTestTemplateResult> {
    const agent = await this.agentRepository.findOne(
      {
        identifier: command.agentIdentifier,
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
      },
      ['_id', 'identifier']
    );

    if (!agent) {
      throw new NotFoundException(`Agent with identifier "${command.agentIdentifier}" was not found.`);
    }

    const integration = await this.integrationRepository.findOne({
      _environmentId: command.environmentId,
      _organizationId: command.organizationId,
      identifier: command.integrationIdentifier,
    });

    if (!integration) {
      throw new NotFoundException(`Integration with identifier "${command.integrationIdentifier}" was not found.`);
    }

    if (integration.providerId !== ChatProviderIdEnum.WhatsAppBusiness) {
      throw new NotFoundException(
        `Integration "${command.integrationIdentifier}" is not a WhatsApp Business integration.`
      );
    }

    // Authorization: ensure the integration is actually linked to this agent
    // before sending outbound messages through it. Without this check an
    // `AGENT_WRITE` caller could trigger sends through unrelated WhatsApp
    // integrations in the same tenant.
    const agentIntegrationLink = await this.agentIntegrationRepository.findOne(
      {
        _environmentId: command.environmentId,
        _organizationId: command.organizationId,
        _agentId: agent._id,
        _integrationId: integration._id,
      },
      ['_id']
    );

    if (!agentIntegrationLink) {
      throw new NotFoundException(
        `Integration "${command.integrationIdentifier}" is not linked to agent "${command.agentIdentifier}".`
      );
    }

    const subscriber = await this.subscriberRepository.findBySubscriberId(command.environmentId, command.subscriberId);

    if (!subscriber) {
      throw new NotFoundException(`Subscriber with id "${command.subscriberId}" was not found.`);
    }

    const subscriberPhone = typeof subscriber.phone === 'string' ? subscriber.phone.trim() : '';

    if (!subscriberPhone) {
      throw new UnprocessableEntityException(
        `Subscriber "${command.subscriberId}" does not have a phone number. Save a phone on the subscriber before sending a test message.`
      );
    }

    const credentials = decryptCredentials(integration.credentials ?? {});
    const accessToken = typeof credentials.apiToken === 'string' ? credentials.apiToken.trim() : '';
    const phoneNumberId =
      typeof credentials.phoneNumberIdentification === 'string' ? credentials.phoneNumberIdentification.trim() : '';

    if (!accessToken || !phoneNumberId) {
      return {
        success: false,
        error: {
          code: 'missing_credentials',
          message: 'Save the WhatsApp Access Token and Phone Number ID before sending a test message.',
        },
      };
    }

    const templateSend = resolveTestTemplateSend(credentials, subscriber);

    let response: Awaited<ReturnType<typeof sendWhatsAppTemplate>>;
    try {
      response = await sendWhatsAppTemplate({
        accessToken,
        phoneNumberId,
        to: normalizePhoneForMeta(subscriberPhone),
        templateName: templateSend.templateName,
        languageCode: templateSend.languageCode,
        bodyParameters: templateSend.bodyParameters,
      });
    } catch (err) {
      this.logger.warn({ err, integrationId: integration._id }, 'WhatsApp test template send failed');

      return {
        success: false,
        error: {
          code: 'unknown',
          message: 'Could not reach Meta to send the test message. Try again in a moment.',
        },
      };
    }

    const error = extractMetaError(response.body);
    if (error || response.statusCode >= 400) {
      const failure = this.classifyMetaError(error, response.statusCode, subscriberPhone, templateSend.templateName);

      if (failure.code === 'recipient_not_allowed') {
        failure.helpUrl = await this.resolveDevConsoleUrl(accessToken);
      }

      this.logger.warn(
        { integrationId: integration._id, statusCode: response.statusCode, metaError: error },
        'WhatsApp test template: Meta rejected send'
      );

      return { success: false, error: failure };
    }

    const messageId = response.body.messages?.[0]?.id;

    return { success: true, messageId };
  }

  /**
   * Best-effort lookup of the Meta App ID via `debug_token` so we can build a
   * deep link straight to the WhatsApp dev console. Failures fall back to the
   * generic apps list page rather than blocking the error response.
   */
  private async resolveDevConsoleUrl(accessToken: string): Promise<string> {
    try {
      const debug = await debugAccessToken(accessToken);
      const appId = debug.body.data?.app_id;
      if (appId) {
        return `${META_DEV_CONSOLE_URL_BASE}/${encodeURIComponent(appId)}/whatsapp-business/wa-dev-console/`;
      }
    } catch (err) {
      this.logger.warn({ err }, 'WhatsApp test template: failed to resolve app_id for help URL');
    }

    return `${META_DEV_CONSOLE_URL_BASE}/`;
  }

  /**
   * Hide shows an Author every text here except `recipient_not_allowed` and `meta_rejected`. Adding Meta's `message` or
   * the recipient to another code means removing it from the redactor's `novuWordedFor` list.
   */
  private classifyMetaError(
    error: MetaErrorSummary | undefined,
    statusCode: number,
    recipient: string,
    templateName: string
  ): SendWhatsAppTestTemplateError {
    const message = error?.message ?? `Meta returned HTTP ${statusCode}`;

    if (error?.code === 131058) {
      return {
        code: 'template_unavailable',
        message:
          templateName === MANUAL_TEST_TEMPLATE
            ? `The "${templateName}" template can only be sent from a Meta public test number. Connect via WhatsApp Embedded Signup to send from your own business number.`
            : `The "${templateName}" template cannot be sent from this phone number. Confirm the template is approved in Meta Business Manager.`,
      };
    }

    if (error?.code === 131030 || error?.subcode === 2494051) {
      return {
        code: 'recipient_not_allowed',
        message: recipientNotAllowedMessage(recipient),
      };
    }

    if (error?.code === 190 || error?.code === 463) {
      return {
        code: 'token_expired',
        message:
          'This access token has expired. Generate a fresh token (or a System User token for production) and save it in Novu.',
      };
    }

    if (error?.code === 132001 || error?.code === 132000 || error?.code === 132005) {
      return {
        code: 'template_unavailable',
        message: `The "${templateName}" template is not available on this WhatsApp Business account. Use WhatsApp Embedded Signup or add an approved template in Meta.`,
      };
    }

    if (error?.code === 131009 || error?.code === 100) {
      return {
        code: 'invalid_recipient',
        message: 'Meta rejected the recipient phone number — double-check the number includes the country code.',
      };
    }

    if (statusCode === 429 || error?.code === 130429) {
      return {
        code: 'rate_limited',
        message: 'Meta is rate-limiting test sends. Wait a few seconds and try again.',
      };
    }

    return { code: 'meta_rejected', message };
  }
}
