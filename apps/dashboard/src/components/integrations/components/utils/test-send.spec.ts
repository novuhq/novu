import { ChatProviderIdEnum, EmailProviderIdEnum, PushProviderIdEnum, SmsProviderIdEnum } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import { getTestSendKind } from './helpers';

describe('getTestSendKind', () => {
  it('emails the signed-in user for the email providers', () => {
    expect(getTestSendKind(EmailProviderIdEnum.Resend)).toBe('self-email');
    expect(getTestSendKind(EmailProviderIdEnum.CustomSMTP)).toBe('self-email');
  });

  it('sends a sample to the endpoint of the webhook providers', () => {
    expect(getTestSendKind(EmailProviderIdEnum.EmailWebhook)).toBe('own-endpoint');
    expect(getTestSendKind(SmsProviderIdEnum.GenericSms)).toBe('own-endpoint');
  });

  it('messages the chat the user links for Telegram', () => {
    expect(getTestSendKind(ChatProviderIdEnum.Telegram)).toBe('linked-chat');
  });

  it('sends to a typed phone number for SMS providers and WhatsApp', () => {
    expect(getTestSendKind(SmsProviderIdEnum.Twilio)).toBe('typed-sms');
    expect(getTestSendKind(SmsProviderIdEnum.SNS)).toBe('typed-sms');
    expect(getTestSendKind(ChatProviderIdEnum.WhatsAppBusiness)).toBe('typed-whatsapp');
  });

  it('offers no test where one needs a device or its own flow', () => {
    for (const providerId of [
      PushProviderIdEnum.FCM,
      PushProviderIdEnum.PushWebhook,
      ChatProviderIdEnum.MsTeams,
      ChatProviderIdEnum.Slack,
      undefined,
    ]) {
      expect(getTestSendKind(providerId)).toBeUndefined();
    }
  });
});
