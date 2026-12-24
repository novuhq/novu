import apn from '@parse/node-apn';
import { describe, expect, test, vi } from 'vitest';
import { APNSPushProvider } from './apns.provider';

test('should trigger apns library correctly', async () => {
  const mockSend = vi.fn(() => {
    return {
      failed: [],
      sent: [
        {
          device: 'device',
        },
      ],
    };
  });

  vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return {
      send: mockSend,
      shutdown: () => {},
    };
  });

  const provider = new APNSPushProvider({
    key: 'key',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  await provider.sendMessage({
    target: ['target'],
    title: 'title',
    content: 'content',
    payload: {
      data: 'data',
    },
    step: {
      digest: false,
      events: undefined,
      total_count: undefined,
    },
    subscriber: {},
  });

  expect(mockSend).toHaveBeenCalledWith(
    {
      encoding: 'utf8',
      payload: { data: 'data' },
      compiled: false,
      aps: {
        alert: {
          body: 'content',
          title: 'title',
        },
      },
      expiry: -1,
      priority: 10,
      topic: 'bundleId',
    },
    ['target']
  );
});

test('should set apns-collapse-id from messageId when collapseId is not in overrides', async () => {
  const mockSend = vi.fn(() => {
    return {
      failed: [],
      sent: [
        {
          device: 'device',
        },
      ],
    };
  });

  vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return {
      send: mockSend,
      shutdown: () => {},
    };
  });

  const provider = new APNSPushProvider({
    key: 'key',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  await provider.sendMessage({
    target: ['target'],
    title: 'title',
    content: 'content',
    messageId: 'message-id-1',
    payload: {
      data: 'data',
    },
    step: {
      digest: false,
      events: undefined,
      total_count: undefined,
    },
    subscriber: {},
  });

  expect(mockSend).toHaveBeenCalledWith(
    expect.objectContaining({
      collapseId: 'message-id-1',
      topic: 'bundleId',
    }),
    ['target']
  );
});

test('should not override collapseId from overrides when messageId is set', async () => {
  const mockSend = vi.fn(() => {
    return {
      failed: [],
      sent: [
        {
          device: 'device',
        },
      ],
    };
  });

  vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return {
      send: mockSend,
      shutdown: () => {},
    };
  });

  const provider = new APNSPushProvider({
    key: 'key',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  await provider.sendMessage({
    target: ['target'],
    title: 'title',
    content: 'content',
    messageId: 'message-id-1',
    payload: {
      data: 'data',
    },
    overrides: {
      collapseId: 'custom-collapse',
    },
    step: {
      digest: false,
      events: undefined,
      total_count: undefined,
    },
    subscriber: {},
  });

  expect(mockSend).toHaveBeenCalledWith(
    expect.objectContaining({
      collapseId: 'custom-collapse',
    }),
    ['target']
  );
});

test('should trigger apns library correctly with _passthrough', async () => {
  const mockSend = vi.fn(() => {
    return {
      failed: [],
      sent: [
        {
          device: 'device',
        },
      ],
    };
  });

  vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return {
      send: mockSend,
      shutdown: () => {},
    };
  });

  const provider = new APNSPushProvider({
    key: 'key',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  await provider.sendMessage(
    {
      target: ['target'],
      title: 'title',
      content: 'content',
      payload: {
        data: 'data',
      },
      step: {
        digest: false,
        events: undefined,
        total_count: undefined,
      },
      subscriber: {},
    },
    {
      urlArgs: ['target'],
      _passthrough: {
        body: {
          topic: '_passthrough',
        },
      },
    }
  );

  expect(mockSend).toHaveBeenCalledWith(
    {
      encoding: 'utf8',
      payload: { data: 'data' },
      compiled: false,
      aps: {
        alert: {
          body: 'content',
          title: 'title',
        },
      },
      expiry: -1,
      priority: 10,
      topic: '_passthrough',
      'url-args': ['target'],
    },
    ['target']
  );
});

const sendMessageOptions = {
  target: ['target'],
  title: 'title',
  content: 'content',
  payload: {
    data: 'data',
  },
  step: {
    digest: false,
    events: undefined,
    total_count: undefined,
  },
  subscriber: {},
};

test('should throw Apple rejection using response.reason', async () => {
  vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return {
      send: vi.fn().mockResolvedValue({
        sent: [],
        failed: [{ device: 'device-1', status: 400, response: { reason: 'BadDeviceToken' } }],
      }),
      shutdown: () => {},
    };
  });

  const provider = new APNSPushProvider({
    key: 'key',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  await expect(provider.sendMessage(sendMessageOptions)).rejects.toThrow('device-1 failed for reason: BadDeviceToken');
});

test('should throw connection error when APNs response is missing', async () => {
  vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return {
      send: vi.fn().mockResolvedValue({
        sent: [],
        failed: [{ device: 'device-1', error: new Error('apn write aborted') }],
      }),
      shutdown: () => {},
    };
  });

  const provider = new APNSPushProvider({
    key: 'key',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  await expect(provider.sendMessage(sendMessageOptions)).rejects.toThrow(
    'device-1 failed for reason: apn write aborted'
  );
});

describe('isTokenInvalid', () => {
  vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return { send: vi.fn(), shutdown: () => {} };
  });

  const provider = new APNSPushProvider({
    key: 'key',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  test('treats Unregistered as an invalid token', () => {
    expect(provider.isTokenInvalid('device-1 failed for reason: Unregistered')).toBe(true);
  });

  test.each([
    'device-1 failed for reason: BadDeviceToken',
    'device-1 failed for reason: DeviceTokenNotForTopic',
    'device-1 failed for reason: apn write aborted',
    '',
  ])('does not treat "%s" as an invalid token', (message) => {
    expect(provider.isTokenInvalid(message)).toBe(false);
  });
});

test('passes the key as a Buffer so node-apn never treats it as a file path', () => {
  const providerSpy = vi.spyOn(apn, 'Provider').mockImplementation(function () {
    return { send: vi.fn(), shutdown: () => {} };
  });

  new APNSPushProvider({
    key: '/etc/passwd',
    keyId: 'keyId',
    teamId: 'teamId',
    bundleId: 'bundleId',
    production: true,
  });

  const options = providerSpy.mock.calls.at(-1)?.[0] as { token: { key: unknown } };
  expect(Buffer.isBuffer(options.token.key)).toBe(true);
  expect((options.token.key as Buffer).toString('utf8')).toBe('/etc/passwd');
});
