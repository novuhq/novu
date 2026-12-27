import { ENDPOINT_TYPES } from '@novu/stateless';
import { expect, test, vi } from 'vitest';
import { safeOutboundJsonSpy } from '../../../utils/test/spy-safe-outbound';
import { GetstreamChatProvider } from './getstream.provider';

test('should trigger getstream correctly', async () => {
  const config = { apiKey: 'test', baseUrl: 'https://www.google.com' };

  const provider = new GetstreamChatProvider(config);
  const spy = vi.spyOn(provider, 'sendMessage').mockImplementation(async () => {
    return {
      dateCreated: new Date(),
    } as any;
  });

  await provider.sendMessage({
    channelData: {
      endpoint: {
        url: 'webhookUrl',
      },
      type: ENDPOINT_TYPES.WEBHOOK,
      identifier: 'test-webhook-identifier',
    },
    content: 'chat message',
  });

  expect(spy).toHaveBeenCalled();
  expect(spy).toHaveBeenCalledWith({
    channelData: {
      endpoint: {
        url: 'webhookUrl',
      },
      type: ENDPOINT_TYPES.WEBHOOK,
      identifier: 'test-webhook-identifier',
    },
    content: 'chat message',
  });
});

test('should trigger getstream correctly with _passthrough', async () => {
  const config = { apiKey: 'test', baseUrl: 'https://www.google.com' };

  const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy({
    headers: {
      'x-webhook-id': 'X-WEBHOOK-ID',
    },
  });

  const provider = new GetstreamChatProvider(config);

  await provider.sendMessage(
    {
      channelData: {
        endpoint: {
          url: 'https://www.google.com/',
        },
        type: ENDPOINT_TYPES.WEBHOOK,
        identifier: 'test-webhook-identifier',
      },
      content: 'chat message',
    },
    {
      _passthrough: {
        body: {
          text: 'passthrough message',
        },
        headers: {
          'X-API-KEY': 'test1',
        },
      },
    }
  );

  expect(mockSafeOutboundJsonRequest).toHaveBeenCalledWith({
    url: 'https://www.google.com/',
    maxRedirects: 0,
    method: 'POST',
    headers: undefined,
    body: {
      headers: {
        'X-API-KEY': 'test1',
      },
      text: 'passthrough message',
    },
  });
});

test.each([['another host', 'https://chat.stream-io-api.com', 'https://attacker.example.com/hook']])(
  'should not send the API key to %s',
  async (_case, baseUrl, url) => {
    const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy();
    const provider = new GetstreamChatProvider({ apiKey: 'test', baseUrl });

    await expect(
      provider.sendMessage({
        channelData: { endpoint: { url }, type: ENDPOINT_TYPES.WEBHOOK, identifier: 'test-webhook-identifier' },
        content: 'chat message',
      })
    ).rejects.toThrow('Server URL');

    expect(mockSafeOutboundJsonRequest).not.toHaveBeenCalled();
  }
);

test.each([undefined, ''])('should keep sending when the integration has no Server URL (%j)', async (baseUrl) => {
  const { mockSafeOutboundJsonRequest } = safeOutboundJsonSpy();
  const provider = new GetstreamChatProvider({ apiKey: 'test', baseUrl });

  await provider.sendMessage({
    channelData: {
      endpoint: { url: 'https://hooks.example.com/hook' },
      type: ENDPOINT_TYPES.WEBHOOK,
      identifier: 'test-webhook-identifier',
    },
    content: 'chat message',
  });

  expect(mockSafeOutboundJsonRequest).toHaveBeenCalledWith(
    expect.objectContaining({ url: 'https://hooks.example.com/hook' })
  );
});
