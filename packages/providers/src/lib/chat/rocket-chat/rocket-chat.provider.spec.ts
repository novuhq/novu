import { ENDPOINT_TYPES } from '@novu/stateless';
import { expect, test } from 'vitest';
import { safeOutboundJsonSpy } from '../../../utils/test/spy-safe-outbound';
import { RocketChatProvider } from './rocket-chat.provider';

const rootUrl = 'https://rocketchat.example.com';

test('should trigger rocket-chat library correctly', async () => {
  const mockConfig = {
    user: '<your-user>',
    token: '<your-auth-token>',
    baseUrl: rootUrl,
  };
  const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy({
    body: {
      message: {
        _id: 'id',
        ts: new Date().toISOString(),
      },
    },
  });
  const provider = new RocketChatProvider(mockConfig);

  await provider.sendMessage({
    channelData: {
      endpoint: {
        url: rootUrl,
        channel: '<your-channel>',
      },
      type: ENDPOINT_TYPES.WEBHOOK,
      identifier: 'test-webhook-identifier',
    },
    content: '<your-chat-message>',
  });

  expect(mockSafeOutboundJsonRequest).toHaveBeenCalledWith({
    url: `${rootUrl}/api/v1/chat.sendMessage`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-auth-token': '<your-auth-token>',
      'x-user-id': '<your-user>',
    },
    body: {
      message: {
        msg: '<your-chat-message>',
        rid: '<your-channel>',
      },
    },
    maxRedirects: 0,
  });
});

test('should trigger rocket-chat library correctly with _passthrough', async () => {
  const mockConfig = {
    user: '<your-user>',
    token: '<your-auth-token>',
    baseUrl: rootUrl,
  };
  const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy({
    body: {
      message: {
        _id: 'id',
        ts: new Date().toISOString(),
      },
    },
  });
  const provider = new RocketChatProvider(mockConfig);

  await provider.sendMessage(
    {
      channelData: {
        endpoint: {
          url: rootUrl,
          channel: '<your-channel>',
        },
        type: ENDPOINT_TYPES.WEBHOOK,
        identifier: 'test-webhook-identifier',
      },
      content: '<your-chat-message>',
    },
    {
      _passthrough: {
        body: {
          message: {
            rid: '_passthrough',
          },
        },
        headers: {
          'x-auth-token': '_passthrough',
          Host: 'another-site.example.com',
        },
      },
    }
  );

  expect(mockSafeOutboundJsonRequest).toHaveBeenCalledWith({
    url: `${rootUrl}/api/v1/chat.sendMessage`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-auth-token': '_passthrough',
      'x-user-id': '<your-user>',
    },
    body: {
      message: {
        msg: '<your-chat-message>',
        rid: '_passthrough',
      },
    },
    maxRedirects: 0,
  });
});

test.each([
  ['another host', rootUrl, 'https://attacker.example.com'],
  ['a lookalike host', rootUrl, 'https://rocketchat.example.com.attacker.example'],
  ['the same host over http', rootUrl, 'http://rocketchat.example.com'],
])('should not send the token to %s', async (_case, baseUrl, url) => {
  const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy();
  const provider = new RocketChatProvider({ user: '<your-user>', token: '<your-auth-token>', baseUrl });

  await expect(
    provider.sendMessage({
      channelData: {
        endpoint: { url, channel: '<your-channel>' },
        type: ENDPOINT_TYPES.WEBHOOK,
        identifier: 'test-webhook-identifier',
      },
      content: '<your-chat-message>',
    })
  ).rejects.toThrow('Server URL');

  expect(mockSafeOutboundJsonRequest).not.toHaveBeenCalled();
});

test.each([undefined, ''])('should keep sending when the integration has no Server URL (%j)', async (baseUrl) => {
  const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy({ body: { message: { _id: 'id', ts: 'now' } } });
  const provider = new RocketChatProvider({ user: '<your-user>', token: '<your-auth-token>', baseUrl });

  await provider.sendMessage({
    channelData: {
      endpoint: { url: rootUrl, channel: '<your-channel>' },
      type: ENDPOINT_TYPES.WEBHOOK,
      identifier: 'test-webhook-identifier',
    },
    content: '<your-chat-message>',
  });

  expect(mockSafeOutboundJsonRequest).toHaveBeenCalledWith(
    expect.objectContaining({ url: `${rootUrl}/api/v1/chat.sendMessage` })
  );
});
