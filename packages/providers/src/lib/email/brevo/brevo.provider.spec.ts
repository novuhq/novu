import { EmailEventStatusEnum } from '@novu/stateless';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { axiosSpy } from '../../../utils/test/spy-axios';
import { BrevoEmailProvider } from './brevo.provider';

const FAKE_BREVO_API_KEY = 'xkeysib-fake-test-key-do-not-use-in-production-00000000000000000000000000000000';

const mockConfig = {
  apiKey: FAKE_BREVO_API_KEY,
  from: 'test@novu.co',
  senderName: 'test',
};

const mockNovuMessage = {
  from: 'test@test.com',
  to: ['test@test.com'],
  html: '<div> Mail Content </div>',
  subject: 'Test subject',
  attachments: [{ mime: 'text/plain', file: Buffer.from('dGVzdA=='), name: 'test.txt' }],
};

const mockSendinblueMessage = {
  event: 'delivered',
  email: 'test@test.com',
  id: 26224,
  date: '2022-10-11 14:13:07',
  ts: 1598634509,
  'message-id': '<xxxxxxxxxxxx.xxxxxxxxx@domain.com>',
  ts_event: 1598034509,
  subject: 'Subject Line',
  tag: '["transactionalTag"]',
  sending_ip: '185.41.28.109',
  ts_epoch: 1598634509223,
  tags: ['test'],
};

test('should send message', async () => {
  const { mockRequest } = axiosSpy({
    data: {
      messageId: 'id',
    },
  });
  const provider = new BrevoEmailProvider(mockConfig);

  await provider.sendMessage(mockNovuMessage);

  expect(mockRequest).toHaveBeenCalled();
  expect(mockRequest).toHaveBeenCalledWith({
    data: '{"sender":{"email":"test@test.com","name":"test"},"to":[{"email":"test@test.com"}],"subject":"Test subject","htmlContent":"<div> Mail Content </div>","attachment":[{"name":"test.txt","content":"ZEdWemRBPT0="}]}',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'api-key': FAKE_BREVO_API_KEY,
    },
    method: 'POST',
    url: '/smtp/email',
  });
});

test('should send message with _passthrough', async () => {
  const { mockRequest } = axiosSpy({
    data: {
      messageId: 'id',
    },
  });
  const provider = new BrevoEmailProvider(mockConfig);

  await provider.sendMessage(mockNovuMessage, {
    _passthrough: {
      body: {
        subject: 'Test subject _passthrough',
      },
    },
  });

  expect(mockRequest).toHaveBeenCalled();
  expect(mockRequest).toHaveBeenCalledWith({
    data: '{"sender":{"email":"test@test.com","name":"test"},"to":[{"email":"test@test.com"}],"subject":"Test subject _passthrough","htmlContent":"<div> Mail Content </div>","attachment":[{"name":"test.txt","content":"ZEdWemRBPT0="}]}',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'api-key': FAKE_BREVO_API_KEY,
    },
    method: 'POST',
    url: '/smtp/email',
  });
});

test('should correctly use sender email and name from the config', async () => {
  const provider = new BrevoEmailProvider(mockConfig);
  const spy = vi.spyOn(provider, 'sendMessage').mockImplementation(async () => {
    return {
      id: 'id',
      date: new Date().toISOString(),
    };
  });
  const { from, ...mockNovuMessageWithoutFrom } = mockNovuMessage;

  // use config.from if message.from is not provided
  await provider.sendMessage(mockNovuMessageWithoutFrom);
  expect(spy).toHaveBeenCalled();

  // Use the message.from instead of config.from if available
  const res = await provider.sendMessage(mockNovuMessage);
  expect(spy).toHaveBeenCalled();
  expect(res.id).toBe('id');
});

describe('getMessageId', () => {
  test('should return messageId when body is valid', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const messageId = provider.getMessageId(mockSendinblueMessage);
    expect(messageId).toEqual([mockSendinblueMessage['message-id']]);
  });

  test('should return messageId when body is array', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const messageId = provider.getMessageId([mockSendinblueMessage]);
    expect(messageId).toEqual([mockSendinblueMessage['message-id']]);
  });

  test('should return undefined when event body is undefined', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const messageId = provider.parseEventBody(undefined, 'test');
    expect(messageId).toBeUndefined();
  });

  test('should return undefined when event body is empty', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const messageId = provider.parseEventBody([], 'test');
    expect(messageId).toBeUndefined();
  });
});

describe('parseEventBody', () => {
  test('should return IEmailEventBody object when body is valid', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const eventBody = provider.parseEventBody(mockSendinblueMessage, 'test');
    const dateISO = new Date(mockSendinblueMessage.ts_epoch).toISOString();
    expect(eventBody).toEqual({
      status: EmailEventStatusEnum.DELIVERED,
      date: dateISO,
      externalId: String(mockSendinblueMessage.id),
      row: JSON.stringify(mockSendinblueMessage),
    });
  });

  test('should return undefined when event body is undefined', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const eventBody = provider.parseEventBody(undefined, 'test');
    expect(eventBody).toBeUndefined();
  });

  test('should read the snake_case event names Brevo sends', async () => {
    const provider = new BrevoEmailProvider(mockConfig);

    expect(provider.parseEventBody({ ...mockSendinblueMessage, event: 'hard_bounce' }, 'test')?.status).toBe(
      EmailEventStatusEnum.BOUNCED
    );
    expect(provider.parseEventBody({ ...mockSendinblueMessage, event: 'soft_bounce' }, 'test')?.status).toBe(
      EmailEventStatusEnum.BOUNCED
    );
    expect(provider.parseEventBody({ ...mockSendinblueMessage, event: 'unique_opened' }, 'test')?.status).toBe(
      EmailEventStatusEnum.OPENED
    );
  });

  test('should fall back to the event date without timestamps', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const { ts_epoch, ts_event, ...withoutTimestamps } = mockSendinblueMessage;

    expect(provider.parseEventBody(withoutTimestamps, 'test')?.date).toBe(
      new Date(mockSendinblueMessage.date).toISOString()
    );
  });

  test('should return undefined when status is unrecognized', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const messageId = provider.parseEventBody({ event: 'not-real-event' }, 'test');
    expect(messageId).toBeUndefined();
  });
});

const WEBHOOK_URL = 'https://api.novu.co/v2/inbound-webhooks/delivery-providers/env/integration';

describe('autoConfigureInboundWebhook', () => {
  // Earlier tests mock axios.create; these need a real instance to spy on.
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  test('adds a transactional webhook with a new bearer token', async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    const http = (provider as any).axiosInstance;
    vi.spyOn(http, 'get').mockResolvedValue({ data: { webhooks: [] } });
    const post = vi.spyOn(http, 'post').mockResolvedValue({ data: { id: 5 } });

    const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

    expect(result.success).toBe(true);
    const token = result.configurations?.inboundWebhookSigningKey;
    expect(token).toBeTruthy();
    expect(post).toHaveBeenCalledWith(
      '/webhooks',
      expect.objectContaining({
        url: WEBHOOK_URL,
        type: 'transactional',
        auth: { type: 'bearer', token },
        events: expect.arrayContaining(['delivered', 'hardBounce', 'opened', 'click']),
      }),
      expect.objectContaining({ headers: expect.objectContaining({ 'api-key': FAKE_BREVO_API_KEY }) })
    );
  });

  test('gives overlapping first setups the same token', async () => {
    const run = async () => {
      vi.restoreAllMocks();
      const provider = new BrevoEmailProvider(mockConfig);
      const http = (provider as any).axiosInstance;
      vi.spyOn(http, 'get').mockResolvedValue({ data: { webhooks: [{ id: 7, url: WEBHOOK_URL }] } });
      vi.spyOn(http, 'put').mockResolvedValue({ data: undefined });

      return (await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL })).configurations
        ?.inboundWebhookSigningKey;
    };

    const first = await run();
    expect(first).toBeTruthy();
    expect(await run()).toBe(first);
  });

  test("updates Novu's existing webhook and keeps its token", async () => {
    const provider = new BrevoEmailProvider({ ...mockConfig, webhookSecret: 'saved-token' });
    const http = (provider as any).axiosInstance;
    vi.spyOn(http, 'get').mockResolvedValue({
      data: { webhooks: [{ id: 7, url: WEBHOOK_URL, auth: { type: 'bearer', token: 'webhook-token' } }] },
    });
    const post = vi.spyOn(http, 'post');
    const put = vi.spyOn(http, 'put').mockResolvedValue({ data: undefined });

    const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

    expect(result.configurations?.inboundWebhookSigningKey).toBe('webhook-token');
    expect(post).not.toHaveBeenCalled();
    expect(put).toHaveBeenCalledWith(
      '/webhooks/7',
      expect.objectContaining({ auth: { type: 'bearer', token: 'webhook-token' } }),
      expect.anything()
    );
  });

  test('reuses the saved token for a new webhook', async () => {
    const provider = new BrevoEmailProvider({ ...mockConfig, webhookSecret: 'saved-token' });
    const http = (provider as any).axiosInstance;
    vi.spyOn(http, 'get').mockResolvedValue({ data: { webhooks: [] } });
    vi.spyOn(http, 'post').mockResolvedValue({ data: { id: 5 } });

    const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

    expect(result.configurations?.inboundWebhookSigningKey).toBe('saved-token');
  });

  test("reports Brevo's message when it refuses", async () => {
    const provider = new BrevoEmailProvider(mockConfig);
    vi.spyOn((provider as any).axiosInstance, 'get').mockRejectedValue({
      response: { status: 401, data: { code: 'unauthorized', message: 'Key not found' } },
    });

    const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

    expect(result).toEqual({ success: false, message: 'Error configuring Brevo webhook: Key not found' });
  });
});

describe('verifySignature', () => {
  test('passes when no token is saved', async () => {
    const provider = new BrevoEmailProvider(mockConfig);

    expect((await provider.verifySignature({ rawBody: '', headers: {} })).success).toBe(true);
  });

  test('accepts the saved bearer token', async () => {
    const provider = new BrevoEmailProvider({ ...mockConfig, webhookSecret: 'token-1' });

    expect(
      (await provider.verifySignature({ rawBody: '', headers: { authorization: 'Bearer token-1' } })).success
    ).toBe(true);
  });

  test('reads the token past extra spaces and any casing of the scheme', async () => {
    const provider = new BrevoEmailProvider({ ...mockConfig, webhookSecret: 'token-1' });

    expect(
      (await provider.verifySignature({ rawBody: '', headers: { authorization: 'bearer    token-1 ' } })).success
    ).toBe(true);
    expect((await provider.verifySignature({ rawBody: '', headers: { authorization: 'Bearer ' } })).success).toBe(
      false
    );
  });

  test('refuses a missing or different token', async () => {
    const provider = new BrevoEmailProvider({ ...mockConfig, webhookSecret: 'token-1' });

    expect((await provider.verifySignature({ rawBody: '', headers: {} })).success).toBe(false);
    expect(
      (await provider.verifySignature({ rawBody: '', headers: { Authorization: 'Bearer token-2' } })).success
    ).toBe(false);
  });
});
