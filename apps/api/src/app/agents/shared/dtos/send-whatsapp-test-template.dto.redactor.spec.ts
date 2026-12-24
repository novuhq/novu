import { buildRedactionPolicy, type RedactionPolicy } from '@novu/application-generic';
import { type DataPrivacySettings, HIDDEN_VALUE, resolveDataPrivacySettings } from '@novu/shared';
import { expect } from 'chai';
import { recipientNotAllowedMessage } from '../util/recipient-not-allowed-message';
import { SendWhatsAppTestTemplateResponseDto } from './send-whatsapp-test-template.dto';
import { SendWhatsAppTestTemplateResponseDtoRedactor } from './send-whatsapp-test-template.dto.redactor';

const H = HIDDEN_VALUE;
const MEMBER_ID = 'member-1';
const HELP_URL = 'https://developers.facebook.com/apps/1/whatsapp-business/wa-dev-console/';

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  return buildRedactionPolicy(resolveDataPrivacySettings({ hide: { enabled: true, ...hide } }), { _id: MEMBER_ID });
}

function sent(subscriberId = 'maya'): SendWhatsAppTestTemplateResponseDto {
  // Meta's message IDs hold the recipient's number in base64.
  const messageId = `wamid.${Buffer.from('14155551234').toString('base64')}`;

  return { subscriberId, success: true, messageId };
}

function failed(code: string, message: string): SendWhatsAppTestTemplateResponseDto {
  return { subscriberId: 'maya', success: false, error: { code, message, helpUrl: HELP_URL } };
}

function redact(response: SendWhatsAppTestTemplateResponseDto, hide: Partial<DataPrivacySettings['hide']> = {}) {
  return SendWhatsAppTestTemplateResponseDtoRedactor.redact(response, hiding(hide));
}

describe('SendWhatsAppTestTemplateResponseDtoRedactor', () => {
  it('hides the message ID, which holds the recipient’s number', () => {
    expect(redact(sent())).to.deep.equal({
      subscriberId: 'maya',
      success: true,
      messageId: H,
      redaction: { hidden: ['messageId'], wholeBlocks: [], filtered: [] },
    });
  });

  it('hides a refused recipient’s number however it is stored, keeping what to do about it', () => {
    for (const phone of ['+14155551234', '4155551234', '(415) 555-1234']) {
      const { error } = redact(failed('recipient_not_allowed', recipientNotAllowedMessage(phone)));

      expect(error, phone).to.deep.equal({
        code: 'recipient_not_allowed',
        message: recipientNotAllowedMessage(H),
        helpUrl: HELP_URL,
      });
    }
  });

  it('hides a number or an email in Meta’s own text, with or without a plus, keeping its error codes', () => {
    const { error } = redact(
      failed('meta_rejected', '(#131026) 14155551234 and +1 415-555-1234 (maya@acme.com) can’t receive it, see 2494010')
    );

    expect(error?.message).to.equal(`(#131026) ${H} and ${H} (${H}) can’t receive it, see 2494010`);
  });

  it('leaves the answer as it is with Subscriber details unchecked', () => {
    const refused = failed('recipient_not_allowed', recipientNotAllowedMessage('+14155551234'));

    expect(redact(sent(), { subscriber: false })).to.deep.equal(sent());
    expect(redact(refused, { subscriber: false })).to.deep.equal(refused);
  });

  it('leaves the answer as it is for a member testing with their own subscriber', () => {
    expect(redact(sent(MEMBER_ID))).to.deep.equal(sent(MEMBER_ID));
  });
});
