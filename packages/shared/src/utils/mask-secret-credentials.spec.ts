import { describe, expect, it } from 'vitest';
import { ChatProviderIdEnum, EmailProviderIdEnum, PushProviderIdEnum, SmsProviderIdEnum } from '../types';
import {
  isMaskedSecret,
  MASKED_SECRET_FILL,
  maskSecret,
  maskSecretConfigurations,
  maskSecretCredentials,
  restoreMaskedConfigurations,
  restoreMaskedCredentials,
} from './mask-secret-credentials';

const SENDGRID = EmailProviderIdEnum.SendGrid;
const API_KEY = 'SG.abcdefghijklmnop3f9a';

describe('maskSecret', () => {
  it('keeps the first 3 and last 4 characters', () => {
    expect(maskSecret(API_KEY)).toBe(`SG.${MASKED_SECRET_FILL}3f9a`);
  });

  it('shows only the last 4 characters of a short secret', () => {
    expect(maskSecret('hunter2024')).toBe(`${MASKED_SECRET_FILL}2024`);
  });

  it('shows nothing of a very short secret', () => {
    expect(maskSecret('hunter2')).toBe(MASKED_SECRET_FILL);
  });

  it('shows nothing of a JSON or multi-line secret', () => {
    expect(maskSecret('{"private_key":"abcdefghijklmnop"}')).toBe(MASKED_SECRET_FILL);
    expect(maskSecret('-----BEGIN KEY-----\nabcdefghijkl')).toBe(MASKED_SECRET_FILL);
  });

  it('keeps a known authorization scheme and masks its token', () => {
    expect(maskSecret('Bearer nv9604-demo-bearer-token')).toBe(`Bearer nv9${MASKED_SECRET_FILL}oken`);
    expect(maskSecret('bearer nv9604-demo-bearer-token')).toBe(`bearer nv9${MASKED_SECRET_FILL}oken`);
    expect(maskSecret('Token ghp_abcdefghijkl')).toBe(`Token ghp${MASKED_SECRET_FILL}ijkl`);
    expect(maskSecret('Bot MTIzNDU2Nzg5MDEy')).toBe(`Bot MTI${MASKED_SECRET_FILL}MDEy`);
    expect(maskSecret('ApiKey nvsk_abcdefghijkl')).toBe(`ApiKey nvs${MASKED_SECRET_FILL}ijkl`);
  });

  it('masks the token of a known scheme by the rules of any secret', () => {
    expect(maskSecret('Bearer hunter2024')).toBe(`Bearer ${MASKED_SECRET_FILL}2024`);
    expect(maskSecret('Bearer hunter2')).toBe(`Bearer ${MASKED_SECRET_FILL}`);
    expect(maskSecret('Bearer {"token":"abcdefghijkl"}')).toBe(`Bearer ${MASKED_SECRET_FILL}`);
  });

  it('shows nothing of a Basic credential, whose token is a username and password in base64', () => {
    expect(maskSecret('Basic dXNlcm5hbWU6cGFzc3dvcmQ=')).toBe(MASKED_SECRET_FILL);
  });

  it('shows nothing of an unknown scheme or of a value with more than one space', () => {
    expect(maskSecret('Custom abcdefghijklmnop')).toBe(MASKED_SECRET_FILL);
    expect(maskSecret('Bearer abcdefghijkl extra')).toBe(MASKED_SECRET_FILL);
    expect(maskSecret('Bearer  abcdefghijkl')).toBe(MASKED_SECRET_FILL);
  });

  it('masks secrets of different lengths to the same length', () => {
    expect(maskSecret('a'.repeat(20)).length).toBe(maskSecret('a'.repeat(200)).length);
  });
});

describe('maskSecretCredentials', () => {
  it('masks secrets and leaves settings readable', () => {
    const masked = maskSecretCredentials(SENDGRID, { apiKey: API_KEY, from: 'hello@acme.com', senderName: 'Acme' });

    expect(masked).toEqual({ apiKey: `SG.${MASKED_SECRET_FILL}3f9a`, from: 'hello@acme.com', senderName: 'Acme' });
  });

  it('leaves the WhatsApp webhook verify token readable', () => {
    const masked = maskSecretCredentials(ChatProviderIdEnum.WhatsAppBusiness, {
      apiToken: 'EAAGabcdefghijklmnop',
      token: 'verify-token-1234567890',
    });

    expect(isMaskedSecret(masked.apiToken)).toBe(true);
    expect(masked.token).toBe('verify-token-1234567890');
  });

  it('masks MessageBird and Azure SMS access keys', () => {
    const messagebird = maskSecretCredentials(SmsProviderIdEnum.MessageBird, { accessKey: 'live_abcdefghijklmnop' });
    const azure = maskSecretCredentials(SmsProviderIdEnum.AzureSms, {
      accessKey: 'endpoint=https://acme.communication.azure.com/;accesskey=abcdefghijklmnop',
    });

    expect(isMaskedSecret(messagebird.accessKey)).toBe(true);
    expect(isMaskedSecret(azure.accessKey)).toBe(true);
  });

  it("masks a legacy FCM service account kept in `user`, and only FCM's", () => {
    const serviceAccount = JSON.stringify({ project_id: 'acme', private_key: '-----BEGIN PRIVATE KEY-----' });
    const fcm = maskSecretCredentials(PushProviderIdEnum.FCM, { user: serviceAccount });
    const smtp = maskSecretCredentials(EmailProviderIdEnum.CustomSMTP, { user: 'mailer@acme.com' });

    expect(fcm.user).toBe(MASKED_SECRET_FILL);
    expect(smtp.user).toBe('mailer@acme.com');
  });
});

describe('restoreMaskedCredentials', () => {
  const stored = { apiKey: API_KEY, from: 'hello@acme.com' };

  it('puts the stored secret back for an unchanged mask', () => {
    const sent = { ...maskSecretCredentials(SENDGRID, stored), from: 'support@acme.com' };

    expect(restoreMaskedCredentials(SENDGRID, sent, stored)).toEqual({
      credentials: { apiKey: API_KEY, from: 'support@acme.com' },
      unresolvedKeys: [],
    });
  });

  it('keeps a newly typed secret', () => {
    const { credentials } = restoreMaskedCredentials(SENDGRID, { apiKey: 'SG.new-key-0000000000' }, stored);

    expect(credentials.apiKey).toBe('SG.new-key-0000000000');
  });

  it('puts back a MessageBird access key and a legacy FCM service account', () => {
    const accessKey = 'live_abcdefghijklmnop';
    const serviceAccount = JSON.stringify({ project_id: 'acme', private_key: '-----BEGIN PRIVATE KEY-----' });
    const messagebird = SmsProviderIdEnum.MessageBird;
    const fcm = PushProviderIdEnum.FCM;

    expect(
      restoreMaskedCredentials(messagebird, maskSecretCredentials(messagebird, { accessKey }), { accessKey })
        .credentials
    ).toEqual({ accessKey });
    expect(
      restoreMaskedCredentials(fcm, maskSecretCredentials(fcm, { user: serviceAccount }), { user: serviceAccount })
        .credentials
    ).toEqual({ user: serviceAccount });
  });

  it('reports a mask that matches no stored secret', () => {
    const sent = { apiKey: `XX.${MASKED_SECRET_FILL}0000` };

    expect(restoreMaskedCredentials(SENDGRID, sent, stored).unresolvedKeys).toEqual(['apiKey']);
    expect(restoreMaskedCredentials(SENDGRID, sent, undefined).unresolvedKeys).toEqual(['apiKey']);
  });
});

describe('configurations', () => {
  const stored = { inboundWebhookEnabled: true, inboundWebhookSigningKey: 'whsec_abcdefghijklmnop1234' };
  const maskedKey = `whs${MASKED_SECRET_FILL}1234`;

  it('masks the webhook signing key and leaves the other settings readable', () => {
    expect(maskSecretConfigurations(stored)).toEqual({
      inboundWebhookEnabled: true,
      inboundWebhookSigningKey: maskedKey,
    });
  });

  it('puts the stored signing key back for an unchanged mask', () => {
    const sent = { inboundWebhookEnabled: false, inboundWebhookSigningKey: maskedKey };

    expect(restoreMaskedConfigurations(sent, stored)).toEqual({
      configurations: { inboundWebhookEnabled: false, inboundWebhookSigningKey: stored.inboundWebhookSigningKey },
      unresolvedKeys: [],
    });
  });

  it('reports a mask that matches no stored signing key', () => {
    const sent = { inboundWebhookSigningKey: `xxx${MASKED_SECRET_FILL}0000` };

    expect(restoreMaskedConfigurations(sent, stored).unresolvedKeys).toEqual(['inboundWebhookSigningKey']);
  });
});
