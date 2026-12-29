import { type ChannelEndpointType, ChannelTypeEnum, ENDPOINT_TYPES, HIDDEN_VALUE } from '@novu/shared';
import { describe, expect, it } from 'vitest';
import type {
  ChatCredentialItem,
  ChatIntegrationRow,
  EditableCredentialRow,
  ReadonlyCredentialRow,
} from './build-credential-groups';
import { hasHiddenCredentials, isSingleWebhookCard } from './hidden-credentials';

const readonlyRow = (value: string): ReadonlyCredentialRow => ({
  id: 'email',
  kind: 'readonly',
  channel: ChannelTypeEnum.EMAIL,
  providerId: '',
  displayName: 'Email',
  value,
  overviewField: 'email',
  hideProviderHeader: true,
});

const pushRow = (values: string[]): EditableCredentialRow => ({
  id: 'fcm:fcm-1',
  kind: 'editable',
  channel: ChannelTypeEnum.PUSH,
  providerId: 'fcm',
  displayName: 'FCM',
  integrationIdentifier: 'fcm-1',
  values,
});

const webhookItem = (url: string): ChatCredentialItem => ({
  id: 'webhook:discord-1',
  source: 'webhook',
  providerId: 'discord',
  displayName: 'Discord',
  integrationIdentifier: 'discord-1',
  payload: { url },
});

const endpointItem = (type: ChannelEndpointType, payload: Record<string, string>) =>
  ({
    id: `endpoint:${type}`,
    source: 'endpoint',
    providerId: 'slack',
    displayName: 'Slack',
    integrationIdentifier: 'slack-1',
    endpointIdentifier: type,
    endpointType: type,
    payload,
  }) as ChatCredentialItem;

const chatRow = (items: ChatCredentialItem[]): ChatIntegrationRow => ({
  id: 'chat:slack:slack-1',
  kind: 'chatIntegration',
  channel: ChannelTypeEnum.CHAT,
  providerId: 'slack',
  displayName: 'Slack',
  integrationIdentifier: 'slack-1',
  items,
  addableTypes: [],
});

describe('hasHiddenCredentials', () => {
  it('is true when Hide masked the email or phone a row shows', () => {
    expect(hasHiddenCredentials(readonlyRow(HIDDEN_VALUE))).toBe(true);
    expect(hasHiddenCredentials(readonlyRow('jane@acme.com'))).toBe(false);
    expect(hasHiddenCredentials(readonlyRow(''))).toBe(false);
  });

  it('is true when Hide masked a push device token', () => {
    expect(hasHiddenCredentials(pushRow([HIDDEN_VALUE, HIDDEN_VALUE, HIDDEN_VALUE]))).toBe(true);
    expect(hasHiddenCredentials(pushRow(['token-1']))).toBe(false);
    expect(hasHiddenCredentials(pushRow([]))).toBe(false);
  });

  it('is true when Hide masked a value inside a chat credential', () => {
    expect(hasHiddenCredentials(chatRow([endpointItem(ENDPOINT_TYPES.SLACK_USER, { userId: HIDDEN_VALUE })]))).toBe(
      true
    );
    expect(hasHiddenCredentials(chatRow([endpointItem(ENDPOINT_TYPES.SLACK_USER, { userId: 'U123' })]))).toBe(false);
  });
});

describe('isSingleWebhookCard', () => {
  it('is true for a card holding only a webhook URL, stored or as an endpoint', () => {
    expect(isSingleWebhookCard(chatRow([webhookItem(HIDDEN_VALUE)]))).toBe(true);
    expect(isSingleWebhookCard(chatRow([endpointItem(ENDPOINT_TYPES.WEBHOOK, { url: HIDDEN_VALUE })]))).toBe(true);
  });

  it('is false for a list of credentials or another kind of endpoint', () => {
    expect(
      isSingleWebhookCard(chatRow([webhookItem(HIDDEN_VALUE), endpointItem(ENDPOINT_TYPES.WEBHOOK, { url: 'x' })]))
    ).toBe(false);
    expect(isSingleWebhookCard(chatRow([endpointItem(ENDPOINT_TYPES.SLACK_CHANNEL, { channelId: 'C1' })]))).toBe(false);
    expect(isSingleWebhookCard(chatRow([]))).toBe(false);
  });
});
