import { ChannelTypeEnum, ChatProviderIdEnum, type IIntegration, PushProviderIdEnum } from '@novu/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  describeCredentialDecision,
  describeCredentialFormBlocker,
  getCredentialIntegrations,
  getCredentialSaveState,
  isCredentialRequest,
  isValidCredentialValue,
  pickInitialIntegration,
  readCredentialRequest,
  runCredentialSave,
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

describe('describeCredentialFormBlocker', () => {
  const ready = {
    request: { subscriberId: 'user_123', channel: ChannelTypeEnum.PUSH } as const,
    editsEnabled: true,
    integrations: 'loaded' as const,
    hasOptions: true,
    environmentName: 'Production',
  };

  it('shows the form once the integrations are in and edits from Copilot are on', () => {
    expect(describeCredentialFormBlocker(ready)).toBeUndefined();
  });

  it('shows no form while edits from Copilot are off, though the save would go through the dashboard', () => {
    expect(describeCredentialFormBlocker({ ...ready, editsEnabled: false })).toBe(
      "An admin turned off edits from Copilot in Organization settings. Add it on the subscriber's page."
    );
  });

  it('shows no form until the setting is known, so a slow or failed read never lets a save through', () => {
    expect(describeCredentialFormBlocker({ ...ready, editsEnabled: 'loading' })).toBe('Checking the Copilot settings…');
    expect(describeCredentialFormBlocker({ ...ready, editsEnabled: 'error' })).toBe(
      "Couldn't check whether edits from Copilot are on. Reopen the Copilot to try again."
    );
  });

  it('waits for the integrations, and says so when they fail to load, instead of saying there are none', () => {
    expect(describeCredentialFormBlocker({ ...ready, integrations: 'loading', hasOptions: false })).toBe(
      'Loading integrations…'
    );
    expect(describeCredentialFormBlocker({ ...ready, integrations: 'error', hasOptions: false })).toBe(
      "Couldn't load the integrations. Reopen the Copilot to try again."
    );
  });

  // A failed refetch keeps the integrations it had, which count as loaded: no match means none, not a load error.
  it('names the environment that has no integration to save to', () => {
    expect(describeCredentialFormBlocker({ ...ready, hasOptions: false })).toBe(
      'Production has no active push integration. Connect one in Integrations first.'
    );
    expect(
      describeCredentialFormBlocker({
        ...ready,
        request: { subscriberId: 'user_123', channel: ChannelTypeEnum.CHAT },
        hasOptions: false,
      })
    ).toBe(
      "Production has no active chat integration that takes a webhook URL alone. Add the webhook on the subscriber's page."
    );
  });
});

describe('runCredentialSave', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('saves once per approval, even when a second card asks while the first save runs', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeCredentialSaves(listener);
    let finish: () => void = () => {};
    const save = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));

    const first = runCredentialSave('approval_once', save);
    expect(getCredentialSaveState('approval_once')).toBe('saving');
    await expect(runCredentialSave('approval_once', save)).resolves.toBe(false);

    finish();
    await expect(first).resolves.toBe(true);
    expect(getCredentialSaveState('approval_once')).toBe('saved');
    await expect(runCredentialSave('approval_once', save)).resolves.toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
  });

  it('clears a failed save so the user can try again, and rethrows', async () => {
    await expect(runCredentialSave('approval_failed', () => Promise.reject(new Error('400')))).rejects.toThrow('400');
    expect(getCredentialSaveState('approval_failed')).toBeUndefined();

    await expect(runCredentialSave('approval_failed', () => Promise.resolve())).resolves.toBe(true);
  });

  it('remembers a saved approval across a reload, which resumes the pending approval', async () => {
    const stored = new Map<string, string>();
    vi.stubGlobal('sessionStorage', {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
    });

    await runCredentialSave('approval_reloaded', () => Promise.resolve());
    expect(JSON.parse(stored.get('novu-copilot-saved-credential-approvals') ?? '[]')).toContain('approval_reloaded');

    // A reload starts the module over, filling it from session storage.
    vi.resetModules();
    const reloaded = await import('./copilot-credential');
    expect(reloaded.getCredentialSaveState('approval_reloaded')).toBe('saved');
    expect(reloaded.getCredentialSaveState('approval_never_saved')).toBeUndefined();
  });
});

describe('describeCredentialDecision', () => {
  it('records an approved request as saved', () => {
    expect(describeCredentialDecision('approved', 'saved')).toBe('Saved');
  });

  it('never calls a value saved, or still saving, "Not saved" when a new message expired the request', () => {
    expect(describeCredentialDecision('denied', 'saved')).toBe("Saved, but the Copilot wasn't told");
    expect(describeCredentialDecision('denied', 'saving')).toBe("Saving, but the Copilot wasn't told");
    expect(describeCredentialDecision('denied', undefined)).toBe('Not saved');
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
