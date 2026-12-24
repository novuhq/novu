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

  it('hides Meta’s own text, which can quote the recipient in any format', () => {
    for (const quoted of ['14155551234', '5551234', '415-555-1234', 'Maya']) {
      const { error, redaction } = redact(failed('meta_rejected', `(#131026) ${quoted} can’t receive it`));

      expect(error, quoted).to.deep.equal({ code: 'meta_rejected', message: H, helpUrl: HELP_URL });
      expect(redaction?.hidden, quoted).to.deep.equal(['error.message']);
    }
  });

  it('hides the text of a code it doesn’t know', () => {
    expect(redact(failed('new_code', '14155551234 was refused')).error?.message).to.equal(H);
  });

  it('keeps the text of an error Novu words itself', () => {
    const expired = failed('token_expired', 'This access token has expired.');

    expect(redact(expired)).to.deep.equal(expired);
  });

  it('leaves the answer as it is with Subscriber details unchecked', () => {
    const refused = failed('recipient_not_allowed', recipientNotAllowedMessage('+14155551234'));
    const rejected = failed('meta_rejected', '14155551234 can’t receive it');

    expect(redact(sent(), { subscriber: false })).to.deep.equal(sent());
    expect(redact(refused, { subscriber: false })).to.deep.equal(refused);
    expect(redact(rejected, { subscriber: false })).to.deep.equal(rejected);
  });

  it('leaves the answer as it is for a member testing with their own subscriber', () => {
    expect(redact(sent(MEMBER_ID))).to.deep.equal(sent(MEMBER_ID));
  });
});
