import { custom, defineRedactor, exceptOwnSubscriber, maskContactDetails, when } from '@novu/application-generic';
import { DataClassEnum, HIDDEN_VALUE } from '@novu/shared';
import { recipientNotAllowedMessage } from '../util/recipient-not-allowed-message';
import type {
  SendWhatsAppTestTemplateErrorDto,
  SendWhatsAppTestTemplateResponseDto,
} from './send-whatsapp-test-template.dto';

/** A phone number as Meta gets it, digits only. Meta's error codes are shorter. */
const BARE_PHONE_NUMBER = /\d{8,}/g;

/** Meta's own text can quote the recipient, with or without the `+` that `maskContactDetails` looks for. */
const hideQuotedRecipient = custom<string>((message, policy) =>
  maskContactDetails.custom(message, policy).replace(BARE_PHONE_NUMBER, HIDDEN_VALUE)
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
            (_message, _error, policy) => policy.modes[DataClassEnum.SUBSCRIBER_PROFILE] === 'visible',
            'visible',
            when(
              (_message, error) => error.code === 'recipient_not_allowed',
              custom(() => recipientNotAllowedMessage(HIDDEN_VALUE)),
              hideQuotedRecipient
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
