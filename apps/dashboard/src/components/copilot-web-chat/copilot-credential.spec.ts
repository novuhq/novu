import { ChannelTypeEnum, ChatProviderIdEnum, type IIntegration, PushProviderIdEnum } from '@novu/shared';
import { describe, expect, it, vi } from 'vitest';
import {
  getCredentialIntegrations,
  getCredentialSaveState,
  isCredentialRequest,
  isValidCredentialValue,
  pickInitialIntegration,
  readCredentialRequest,
  setCredentialSaveState,
  subscribeCredentialSaves,
} from './copilot-credential';

const ENV_ID = 'env-prod';

function integration(overrides: Partial<IIntegration>): IIntegration {
  return {
    _id: overrides.identifier ?? 'id',
    _environmentId: ENV_ID,
    _organizationId: 'org-1',
    providerId: PushProviderIdEnum.FCM,
    channel: ChannelTypeEnum.PUSH,
    credentials: {},
    active: true,
    name: 'Firebase',
    identifier: 'fcm',
    priority: 0,
    primary: false,
    deleted: false,
    deletedAt: '',
    deletedBy: '',
    ...overrides,
  } as IIntegration;
}

describe('isCredentialRequest', () => {
  it('matches the credential request tool, also when the MCP server namespaced it', () => {
    expect(isCredentialRequest('request_subscriber_credential')).toBe(true);
    expect(isCredentialRequest('novu__request_subscriber_credential')).toBe(true);
    expect(isCredentialRequest('update_subscriber')).toBe(false);
  });
});

describe('readCredentialRequest', () => {
  it('reads the subscriber, the channel and the provider the Copilot named', () => {
    expect(readCredentialRequest({ subscriberId: 'user_123', channel: 'push', providerId: 'fcm' })).toEqual({
      subscriberId: 'user_123',
      channel: ChannelTypeEnum.PUSH,
      providerId: 'fcm',
    });
    expect(readCredentialRequest({ subscriberId: 'user_123', channel: 'chat', providerId: null })).toEqual({
      subscriberId: 'user_123',
      channel: ChannelTypeEnum.CHAT,
    });
  });

  it('refuses arguments without a subscriber or with another channel', () => {
    expect(readCredentialRequest({ channel: 'push' })).toBeUndefined();
    expect(readCredentialRequest({ subscriberId: 'user_123', channel: 'sms' })).toBeUndefined();
    expect(readCredentialRequest()).toBeUndefined();
  });
});

describe('getCredentialIntegrations', () => {
  const fcm = integration({ identifier: 'fcm' });
  const expo = integration({ identifier: 'expo', providerId: PushProviderIdEnum.EXPO, name: 'Expo' });
  const discord = integration({
    identifier: 'discord',
    providerId: ChatProviderIdEnum.Discord,
    channel: ChannelTypeEnum.CHAT,
  });
  const telegram = integration({
    identifier: 'telegram',
    providerId: ChatProviderIdEnum.Telegram,
    channel: ChannelTypeEnum.CHAT,
  });
  const whatsapp = integration({
    identifier: 'whatsapp',
    providerId: ChatProviderIdEnum.WhatsAppBusiness,
    channel: ChannelTypeEnum.CHAT,
  });

  it("offers the channel's active integrations in the environment only", () => {
    const all = [
      fcm,
      expo,
      discord,
      integration({ identifier: 'off', active: false }),
      integration({ identifier: 'gone', deleted: true }),
      integration({ identifier: 'dev', _environmentId: 'env-dev' }),
    ];

    expect(getCredentialIntegrations(all, ENV_ID, ChannelTypeEnum.PUSH)).toEqual([fcm, expo]);
  });

  it('offers only the chat integrations a webhook URL alone reaches, not those that need a chat id, a channel or a phone number', () => {
    const rocketChat = integration({
      identifier: 'rocket',
      providerId: ChatProviderIdEnum.RocketChat,
      channel: ChannelTypeEnum.CHAT,
    });

    expect(
      getCredentialIntegrations([discord, telegram, whatsapp, rocketChat, fcm], ENV_ID, ChannelTypeEnum.CHAT)
    ).toEqual([discord]);
  });
});

describe('pickInitialIntegration', () => {
  const fcm = integration({ identifier: 'fcm' });
  const fcmPrimary = integration({ identifier: 'fcm-2', primary: true });
  const expo = integration({ identifier: 'expo', providerId: PushProviderIdEnum.EXPO });

  it("starts on the named provider's primary integration", () => {
    expect(pickInitialIntegration([expo, fcm, fcmPrimary], PushProviderIdEnum.FCM)).toBe(fcmPrimary);
    expect(pickInitialIntegration([fcm, expo], PushProviderIdEnum.EXPO)).toBe(expo);
  });

  it('starts on the primary or first integration when the Copilot named no provider', () => {
    expect(pickInitialIntegration([fcm, fcmPrimary])).toBe(fcmPrimary);
    expect(pickInitialIntegration([expo, fcm])).toBe(expo);
    expect(pickInitialIntegration([])).toBeUndefined();
  });

  it('picks none for a provider the environment lacks, so the user chooses instead of saving to another provider', () => {
    expect(pickInitialIntegration([fcm, expo], PushProviderIdEnum.APNS)).toBeUndefined();
  });
});

describe('setCredentialSaveState', () => {
  it('keeps each approval’s save across card mounts and tells every card that shows it', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCredentialSaves(listener);

    setCredentialSaveState('approval_1', 'saving');
    expect(getCredentialSaveState('approval_1')).toBe('saving');

    setCredentialSaveState('approval_1', 'saved');
    expect(getCredentialSaveState('approval_1')).toBe('saved');
    expect(getCredentialSaveState('approval_2')).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    setCredentialSaveState('approval_1', undefined);
    expect(getCredentialSaveState('approval_1')).toBeUndefined();
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('isValidCredentialValue', () => {
  it('takes any push token and only an http(s) webhook URL', () => {
    expect(isValidCredentialValue(ChannelTypeEnum.PUSH, ' token-1 ')).toBe(true);
    expect(isValidCredentialValue(ChannelTypeEnum.PUSH, '  ')).toBe(false);
    expect(isValidCredentialValue(ChannelTypeEnum.CHAT, 'https://discord.com/api/webhooks/1')).toBe(true);
    expect(isValidCredentialValue(ChannelTypeEnum.CHAT, 'discord.com/api/webhooks/1')).toBe(false);
    expect(isValidCredentialValue(ChannelTypeEnum.CHAT, 'javascript:alert(1)')).toBe(false);
  });
});
