import { defineRedactor, exceptOwnSubscriber } from '@novu/application-generic';
import { DataClassEnum } from '@novu/shared';
import { novuWordedFor } from './novu-worded-error.rule';
import type { SendPhotonTestMessageErrorDto, SendPhotonTestMessageResponseDto } from './send-photon-test-message.dto';

/** The same rules as the WhatsApp test's answer (`send-whatsapp-test-template.dto.redactor.ts`). */
export const SendPhotonTestMessageResponseDtoRedactor = exceptOwnSubscriber(
  defineRedactor<SendPhotonTestMessageResponseDto>(
    {
      subscriberId: 'visible',
      success: 'visible',
      messageId: DataClassEnum.SUBSCRIBER_PROFILE,
      error: defineRedactor<SendPhotonTestMessageErrorDto>(
        { code: 'visible', message: novuWordedFor('missing_credentials', 'unknown') },
        'SendPhotonTestMessageErrorDto'
      ),
    },
    'SendPhotonTestMessageResponseDto'
  )
);
