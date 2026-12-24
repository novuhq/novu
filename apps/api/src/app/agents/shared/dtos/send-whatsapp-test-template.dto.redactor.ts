import { custom, defineRedactor, exceptOwnSubscriber, when } from '@novu/application-generic';
import { DataClassEnum, HIDDEN_VALUE } from '@novu/shared';
import { recipientNotAllowedMessage } from '../util/recipient-not-allowed-message';
import { novuWordedFor } from './novu-worded-error.rule';
import type {
  SendWhatsAppTestTemplateErrorDto,
  SendWhatsAppTestTemplateResponseDto,
} from './send-whatsapp-test-template.dto';

const hideRefusedRecipient = custom<string>((message, policy) =>
  policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] === 'visible' ? message : recipientNotAllowedMessage(HIDDEN_VALUE)
);

/**
 * The test goes to the number stored on a subscriber, which comes back in the error text and, in base64, inside Meta's
 * message ID. The dashboard tests with the member's own subscriber, whose number stays visible to them.
 */
export const SendWhatsAppTestTemplateResponseDtoRedactor = exceptOwnSubscriber(
  defineRedactor<SendWhatsAppTestTemplateResponseDto>(
    {
      subscriberId: 'visible',
      success: 'visible',
      messageId: DataClassEnum.SUBSCRIBER_PROFILE,
      error: defineRedactor<SendWhatsAppTestTemplateErrorDto>(
        {
          code: 'visible',
          message: when(
            (_message, error) => error.code === 'recipient_not_allowed',
            hideRefusedRecipient,
            novuWordedFor(
              'missing_credentials',
              'token_expired',
              'template_unavailable',
              'invalid_recipient',
              'rate_limited',
              'unknown'
            )
          ),
          helpUrl: 'visible',
        },
        'SendWhatsAppTestTemplateErrorDto'
      ),
    },
    'SendWhatsAppTestTemplateResponseDto'
  )
);
