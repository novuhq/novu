import { defineRedactor, exceptOwnSubscriber } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { novuWordedFor } from './novu-worded-error.rule';
import type {
  SendSendblueTestMessageErrorDto,
  SendSendblueTestMessageResponseDto,
} from './send-sendblue-test-message.dto';

/** The same rules as the WhatsApp test's answer (`send-whatsapp-test-template.dto.redactor.ts`). */
export const SendSendblueTestMessageResponseDtoRedactor = exceptOwnSubscriber(
  defineRedactor<SendSendblueTestMessageResponseDto>(
    {
      subscriberId: 'visible',
      success: 'visible',
      messageId: DataClassEnum.SUBSCRIBER_PROFILE,
      error: defineRedactor<SendSendblueTestMessageErrorDto>(
        { code: 'visible', message: novuWordedFor('missing_credentials', 'unknown') },
        'SendSendblueTestMessageErrorDto'
      ),
    },
    'SendSendblueTestMessageResponseDto'
  )
);
