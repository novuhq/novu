import { type RedactionPolicy, UNRESTRICTED_POLICY } from '@novu/application-generic';
import {
  ChannelTypeEnum,
  ChatProviderIdEnum,
  createSensitiveFieldMatcher,
  type DataPrivacySettings,
  HIDDEN_VALUE,
  resolveDataPrivacySettings,
  resolveHideModes,
} from '@novu/shared';
import { expect } from 'chai';
import { GetChannelConnectionResponseDto } from './get-channel-connection-response.dto';
import { GetChannelConnectionResponseDtoRedactor } from './get-channel-connection-response.dto.redactor';
import { ListChannelConnectionsResponseDtoRedactor } from './list-channel-connections-response.dto.redactor';

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  const settings = resolveDataPrivacySettings({ hide: { enabled: true, ...hide } });

  return {
    restricted: true,
    modes: resolveHideModes(settings),
    matcher: createSensitiveFieldMatcher(settings.sensitiveFields),
  };
}

function slackConnection(): GetChannelConnectionResponseDto {
  return {
    identifier: 'connection-1',
    channel: ChannelTypeEnum.CHAT,
    providerId: ChatProviderIdEnum.Slack,
    integrationIdentifier: 'slack-prod',
    subscriberId: 'subscriber-1',
    contextKeys: ['tenant:acme'],
    workspace: { id: 'T123', name: 'Acme HQ', botUserId: 'U999' },
    auth: { accessToken: 'xoxb-secret' },
    createdAt: '2026-12-16T10:00:00.000Z',
    updatedAt: '2026-12-16T11:00:00.000Z',
  };
}

describe('GetChannelConnectionResponseDtoRedactor', () => {
  it('hides the tokens and the workspace name, keeping the IDs and the timestamps', () => {
    const redacted = GetChannelConnectionResponseDtoRedactor.redact(slackConnection(), hiding({}));

    expect(redacted).to.deep.equal({
      ...slackConnection(),
      workspace: { id: 'T123', name: HIDDEN_VALUE, botUserId: 'U999' },
      auth: { accessToken: HIDDEN_VALUE },
      redaction: { hidden: ['workspace.name'], wholeBlocks: ['auth'], filtered: [] },
    });
  });

  it('shows the connection while Subscriber details is unchecked, and to an unrestricted caller', () => {
    expect(
      GetChannelConnectionResponseDtoRedactor.redact(slackConnection(), hiding({ subscriber: false }))
    ).to.deep.equal(slackConnection());
    expect(GetChannelConnectionResponseDtoRedactor.redact(slackConnection(), UNRESTRICTED_POLICY)).to.deep.equal(
      slackConnection()
    );
  });

  it('notes each connection of a list on its own and keeps the cursors and counts', () => {
    const page = { data: [slackConnection()], next: null, previous: null, totalCount: 1, totalCountCapped: false };

    const redacted = ListChannelConnectionsResponseDtoRedactor.redact(page, hiding({}));

    expect(redacted).to.deep.include({ next: null, previous: null, totalCount: 1, totalCountCapped: false });
    expect(redacted.data[0].auth).to.deep.equal({ accessToken: HIDDEN_VALUE });
    expect(redacted.data[0].redaction).to.deep.equal({
      hidden: ['workspace.name'],
      wholeBlocks: ['auth'],
      filtered: [],
    });
  });
});
