import { type RedactionPolicy, UNRESTRICTED_POLICY } from '@novu/application-generic';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  createSensitiveFieldMatcher,
  type DataPrivacySettings,
  ENDPOINT_TYPES,
  HIDDEN_VALUE,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { expect } from 'chai';
import { GetChannelEndpointResponseDto } from './get-channel-endpoint-response.dto';
import { GetChannelEndpointResponseDtoRedactor } from './get-channel-endpoint-response.dto.redactor';
import { ListChannelEndpointsResponseDtoRedactor } from './list-channel-endpoints-response.dto.redactor';

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  const settings = resolveDataPrivacySettings({ hide: { enabled: true, ...hide } });

  return {
    restricted: true,
    modes: resolveHideModes(settings),
    matcher: createSensitiveFieldMatcher(settings.sensitiveFields),
  };
}

function toolWebhookEndpoint(): GetChannelEndpointResponseDto {
  return {
    identifier: 'endpoint-1',
    channel: ChannelTypeEnum.CHAT,
    providerId: ChatProviderIdEnum.Slack,
    integrationIdentifier: 'slack-prod',
    connectionIdentifier: 'connection-1',
    subscriberId: 'subscriber-1',
    contextKeys: ['tenant:acme'],
    type: ENDPOINT_TYPES.TOOL_WEBHOOK,
    endpoint: { url: 'https://hooks.example.com/abc', headers: { Authorization: 'Bearer secret' }, method: 'POST' },
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T11:00:00.000Z',
  };
}

describe('GetChannelEndpointResponseDtoRedactor', () => {
  it('hides every value of the endpoint, keeping its keys, the IDs and the timestamps', () => {
    const redacted = GetChannelEndpointResponseDtoRedactor.redact(toolWebhookEndpoint(), hiding({}));

    expect(redacted).to.deep.equal({
      ...toolWebhookEndpoint(),
      endpoint: { url: HIDDEN_VALUE, headers: { Authorization: HIDDEN_VALUE }, method: HIDDEN_VALUE },
      redaction: { hidden: [], wholeBlocks: ['endpoint'], filtered: [] },
    });
  });

  it('shows the endpoint while Subscriber details is unchecked, and to an unrestricted caller', () => {
    expect(
      GetChannelEndpointResponseDtoRedactor.redact(toolWebhookEndpoint(), hiding({ subscriber: false }))
    ).to.deep.equal(toolWebhookEndpoint());
    expect(GetChannelEndpointResponseDtoRedactor.redact(toolWebhookEndpoint(), UNRESTRICTED_POLICY)).to.deep.equal(
      toolWebhookEndpoint()
    );
  });

  it('notes each endpoint of a list on its own and keeps the cursors and counts', () => {
    const phone = { ...toolWebhookEndpoint(), type: ENDPOINT_TYPES.PHONE, endpoint: { phoneNumber: '+15551234567' } };
    const page = { data: [phone], next: 'cursor-2', previous: null, totalCount: 1, totalCountCapped: false };

    expect(ListChannelEndpointsResponseDtoRedactor.redact(page, hiding({}))).to.deep.equal({
      ...page,
      data: [
        {
          ...phone,
          endpoint: { phoneNumber: HIDDEN_VALUE },
          redaction: { hidden: [], wholeBlocks: ['endpoint'], filtered: [] },
        },
      ],
    });
  });
});
