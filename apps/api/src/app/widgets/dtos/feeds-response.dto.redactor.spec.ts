import { buildRedactionPolicy, type RedactionPolicy } from '@novu/application-generic';
import {
  ActorTypeEnum,
  ButtonTypeEnum,
  ChannelCTATypeEnum,
  ChannelTypeEnum,
  type DataPrivacySettings,
  HIDDEN_VALUE,
  resolveDataPrivacySettings,
} from '@novu/shared';
import { expect } from 'chai';
import { FeedResponseDto, NotificationFeedItemDto } from './feeds-response.dto';
import { FeedResponseDtoRedactor } from './feeds-response.dto.redactor';
import { MessageResponseDto } from './message-response.dto';
import { MessageResponseDtoRedactor } from './message-response.dto.redactor';

const H = HIDDEN_VALUE;

function hiding(hide: Partial<DataPrivacySettings['hide']>): RedactionPolicy {
  return buildRedactionPolicy(
    resolveDataPrivacySettings({ hide: { enabled: true, ...hide }, sensitiveFields: ['otp'] })
  );
}

const cta = {
  type: ChannelCTATypeEnum.REDIRECT,
  data: { url: 'https://example.com/orders/1' },
  action: { buttons: [{ type: ButtonTypeEnum.PRIMARY, content: 'Open order' }], result: {} },
};

function feedItem(actorType = ActorTypeEnum.USER): NotificationFeedItemDto {
  return Object.assign(new NotificationFeedItemDto(), {
    _id: 'message-1',
    _subscriberId: 'subscriber-1',
    transactionId: 'transaction-1',
    channel: ChannelTypeEnum.IN_APP,
    subject: 'Welcome, Ada',
    content: 'Your code is 424242',
    read: false,
    actor: { type: actorType, data: 'https://example.com/actor.png' },
    subscriber: { _id: 'subscriber-1', subscriberId: 'ada', firstName: 'Ada', lastName: 'Lovelace' },
    cta,
    payload: { otp: '424242', city: 'London' },
    data: { orderId: 'order-1' },
  });
}

describe('Feed and message redactors', () => {
  it('hides a feed item’s content, payload, data, call to action and subscriber, keeping IDs and read state', () => {
    const feed: FeedResponseDto = { data: [feedItem()], hasMore: false, pageSize: 10, page: 0 };

    const [item] = FeedResponseDtoRedactor.redact(feed, hiding({})).data;

    expect(item).to.deep.include({
      _id: 'message-1',
      transactionId: 'transaction-1',
      subject: H,
      content: H,
      read: false,
      actor: { type: ActorTypeEnum.USER, data: H },
      subscriber: { _id: 'subscriber-1', subscriberId: 'ada', firstName: H, lastName: H },
      cta: {
        type: ChannelCTATypeEnum.REDIRECT,
        data: { url: H },
        action: { buttons: [{ type: 'primary', content: H }], result: {} },
      },
      payload: { otp: H, city: H },
      data: { orderId: H },
    });
  });

  it('keeps a system actor’s icon, which the workflow set', () => {
    const feed: FeedResponseDto = {
      data: [feedItem(ActorTypeEnum.SYSTEM_CUSTOM)],
      hasMore: false,
      pageSize: 10,
      page: 0,
    };

    expect(FeedResponseDtoRedactor.redact(feed, hiding({})).data[0].actor).to.deep.equal({
      type: ActorTypeEnum.SYSTEM_CUSTOM,
      data: 'https://example.com/actor.png',
    });
  });

  it('hides the data of an actor type added later, as it may be a subscriber’s avatar', () => {
    const feed: FeedResponseDto = {
      data: [feedItem('bot' as ActorTypeEnum)],
      hasMore: false,
      pageSize: 10,
      page: 0,
    };

    expect(FeedResponseDtoRedactor.redact(feed, hiding({})).data[0].actor).to.deep.equal({ type: 'bot', data: H });
  });

  it('hides only the payload keys on the word list with Sensitive fields only', () => {
    const feed: FeedResponseDto = { data: [feedItem()], hasMore: false, pageSize: 10, page: 0 };

    const [item] = FeedResponseDtoRedactor.redact(
      feed,
      hiding({ payload: 'sensitive', messageContent: false, subscriber: false })
    ).data;

    expect(item).to.deep.include({ content: 'Your code is 424242', payload: { otp: H, city: 'London' } });
    expect(item.redaction).to.deep.equal({ hidden: ['payload.otp'], wholeBlocks: [], filtered: [] });
  });

  it('hides a message’s recipient, content and credentials, each by its own option', () => {
    const message = Object.assign(new MessageResponseDto(), {
      _id: 'message-1',
      channel: ChannelTypeEnum.PUSH,
      subject: 'Your order',
      content: 'Shipped',
      email: 'ada@example.com',
      phone: '+15550100',
      deviceTokens: ['token-a'],
      directWebhookUrl: 'https://hooks.example.com/secret',
      payload: { orderId: 'order-1' },
      cta,
    });

    const subscriberOnly = MessageResponseDtoRedactor.redact(
      message,
      hiding({ payload: 'off', messageContent: false, subscriber: true })
    );
    expect(subscriberOnly).to.deep.include({
      subject: 'Your order',
      content: 'Shipped',
      email: H,
      phone: H,
      deviceTokens: [H],
      directWebhookUrl: H,
      payload: { orderId: 'order-1' },
    });

    const contentOnly = MessageResponseDtoRedactor.redact(
      message,
      hiding({ payload: 'off', messageContent: true, subscriber: false })
    );
    expect(contentOnly).to.deep.include({ subject: H, content: H, email: 'ada@example.com' });
    expect(contentOnly.cta.data).to.deep.equal({ url: H });
  });

  it('hides a provider error while Message content is hidden, as it can quote the request, and else its addresses', () => {
    // A failed provider request as the worker stores it: the error with the request body it sent.
    const requestError = JSON.stringify({
      message: 'Request failed with status code 400 for ada@example.com',
      config: { data: '{"text":"Your code is 424242"}' },
    });
    const withError = (errorText: string) =>
      Object.assign(new MessageResponseDto(), { _id: 'message-1', channel: ChannelTypeEnum.CHAT, errorText });

    const contentOnly = MessageResponseDtoRedactor.redact(
      withError(requestError),
      hiding({ payload: 'off', messageContent: true, subscriber: false })
    );
    expect(JSON.parse(contentOnly.errorText ?? '')).to.deep.equal({ message: H, config: { data: H } });
    expect(contentOnly.redaction?.wholeBlocks).to.deep.equal(['errorText']);
    expect(
      MessageResponseDtoRedactor.redact(
        withError('Your code is 424242 was rejected'),
        hiding({ payload: 'off', messageContent: true, subscriber: false })
      ).errorText
    ).to.equal(H);

    const subscriberOnly = MessageResponseDtoRedactor.redact(
      withError(requestError),
      hiding({ payload: 'off', messageContent: false, subscriber: true })
    );
    expect(JSON.parse(subscriberOnly.errorText ?? '')).to.deep.equal({
      message: `Request failed with status code 400 for ${H}`,
      config: { data: '{"text":"Your code is 424242"}' },
    });
  });

  it('hides only what Payloads covers in a stored message, keeping the fields its DTO leaves out', () => {
    const stored = Object.assign(new MessageResponseDto(), {
      _id: 'message-1',
      id: 'message-1',
      __v: 0,
      _jobId: 'job-1',
      updatedAt: '2026-12-16T10:00:00.000Z',
      archived: false,
      tags: ['billing'],
      severity: 'none',
      avatar: 'https://example.com/icon.png',
      data: { orderId: 'order-1' },
      channelData: [{ identifier: 'endpoint-1', type: 'webhook', endpoint: { url: 'https://hooks.example.com/x' } }],
      cta: {
        ...cta,
        action: {
          buttons: [{ type: ButtonTypeEnum.PRIMARY, content: 'Open', url: 'https://example.com', target: '_self' }],
        },
      },
      payload: { orderId: 'order-1' },
    });

    const redacted = MessageResponseDtoRedactor.redact(
      stored,
      hiding({ payload: 'all', messageContent: false, subscriber: false })
    );

    expect(redacted).to.deep.include({
      id: 'message-1',
      __v: 0,
      updatedAt: '2026-12-16T10:00:00.000Z',
      archived: false,
      tags: ['billing'],
      avatar: 'https://example.com/icon.png',
      data: { orderId: 'order-1' },
      payload: { orderId: H },
    });
    expect(redacted.cta.action?.buttons?.[0]).to.deep.include({ url: 'https://example.com', target: '_self' });
    expect(redacted.redaction).to.deep.equal({ hidden: [], wholeBlocks: ['payload'], filtered: [] });

    const subscriberOnly = MessageResponseDtoRedactor.redact(
      stored,
      hiding({ payload: 'off', messageContent: false, subscriber: true })
    );
    expect(subscriberOnly.redaction).to.deep.equal({ hidden: [], wholeBlocks: ['channelData'], filtered: [] });
  });
});
