import { buildRedactionPolicy, type RedactionPolicy } from '@novu/application-generic';
import { type DataPrivacySettings, HIDDEN_VALUE, resolveDataPrivacySettings } from '@novu/shared';
import { expect } from 'chai';
import { SendPhotonTestMessageResponseDtoRedactor } from './send-photon-test-message.dto.redactor';
import { SendSendblueTestMessageResponseDtoRedactor } from './send-sendblue-test-message.dto.redactor';

const H = HIDDEN_VALUE;
const MEMBER_ID = 'member-1';
const REDACTORS = [
  {
    redactor: SendPhotonTestMessageResponseDtoRedactor,
    providerCodes: ['recipient_not_opted_in', 'invalid_recipient', 'photon_rejected'],
  },
  {
    redactor: SendSendblueTestMessageResponseDtoRedactor,
    providerCodes: ['recipient_not_verified', 'invalid_recipient', 'sendblue_rejected'],
  },
];

function hiding(hide: Partial<DataPrivacySettings['hide']> = {}): RedactionPolicy {
  return buildRedactionPolicy(resolveDataPrivacySettings({ hide: { enabled: true, ...hide } }), { _id: MEMBER_ID });
}

function failed(code: string, subscriberId = 'maya', message = 'Could not register recipient +14155551234') {
  return { subscriberId, success: false, error: { code, message } };
}

for (const { redactor, providerCodes } of REDACTORS) {
  describe(`${redactor.name} redactor`, () => {
    it('hides the text of every error the provider words, and of a code it doesn’t know', () => {
      for (const code of [...providerCodes, 'new_code']) {
        expect(redactor.redact(failed(code), hiding()), code).to.deep.equal({
          subscriberId: 'maya',
          success: false,
          error: { code, message: H },
          redaction: { hidden: ['error.message'], wholeBlocks: [], filtered: [] },
        });
      }
    });

    it('keeps the text of the errors Novu words itself', () => {
      for (const code of ['missing_credentials', 'unknown']) {
        const response = failed(code, 'maya', 'Save the API Key before sending a test message.');

        expect(redactor.redact(response, hiding()), code).to.deep.equal(response);
      }
    });

    it('hides the provider’s message ID', () => {
      const sent = { subscriberId: 'maya', success: true, messageId: 'provider-message-id' };

      expect(redactor.redact(sent, hiding()).messageId).to.equal(H);
    });

    it('leaves the answer as it is with Subscriber details unchecked, and for the member’s own subscriber', () => {
      const [code] = providerCodes;

      expect(redactor.redact(failed(code), hiding({ subscriber: false }))).to.deep.equal(failed(code));
      expect(redactor.redact(failed(code, MEMBER_ID), hiding())).to.deep.equal(failed(code, MEMBER_ID));
    });
  });
}
