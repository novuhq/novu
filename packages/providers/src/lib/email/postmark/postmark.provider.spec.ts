import { VerifyCredentialsStatusEnum } from '@novu/stateless';
import { Errors } from 'postmark';
import { expect, test, vi } from 'vitest';
import { PostmarkEmailProvider } from './postmark.provider';

const mockConfig = {
  apiKey: '<postmark-id>',
  from: 'test@test.com',
};

const mockNovuMessage = {
  to: ['test2@test.com'],
  subject: 'test subject',
  html: '<div> Mail Content </div>',
  attachments: [{ mime: 'text/plain', file: Buffer.from('test'), name: 'test.txt' }],
};

const mockMessage = {
  To: 'receiver@example.com',
  SubmittedAt: '2014-02-17T07:25:01.4178645-05:00',
  MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
  ErrorCode: 0,
  Message: 'OK',
};

const mockWebHook = {
  MessageID: '883953f4-6105-42a2-a16a-77a8eac79483',
  Recipient: 'john@example.com',
  DeliveredAt: '2019-11-05T16:33:54.9070259Z',
  Details: 'Test delivery webhook details',
  Tag: 'welcome-email',
  ServerID: 23,
  Metadata: {
    a_key: 'a_value',
    b_key: 'b_value',
  },
  RecordType: 'Delivery',
  MessageStream: 'outbound',
};

test('should trigger postmark correctly', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const spy = vi.spyOn((provider as any).client, 'sendEmail').mockImplementation(async () => {
    return {};
  });

  await provider.sendMessage(mockNovuMessage);

  expect(spy).toHaveBeenCalled();
  expect(spy).toHaveBeenCalledWith({
    From: mockConfig.from,
    To: mockNovuMessage.to[0],
    HtmlBody: mockNovuMessage.html,
    TextBody: mockNovuMessage.html,
    Subject: mockNovuMessage.subject,
    Attachments: [
      {
        Name: 'test.txt',
        Content: Buffer.from('test').toString('base64'),
        ContentID: null,
        ContentType: 'text/plain',
      },
    ],
  });
});

test('should forward custom headers in Postmark Headers format', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const spy = vi.spyOn((provider as any).client, 'sendEmail').mockImplementation(async () => {
    return {};
  });

  await provider.sendMessage({
    ...mockNovuMessage,
    headers: {
      'In-Reply-To': '<original-message-id@example.com>',
      References: '<original-message-id@example.com>',
    },
  });

  expect(spy).toHaveBeenCalledWith(
    expect.objectContaining({
      Headers: [
        { Name: 'In-Reply-To', Value: '<original-message-id@example.com>' },
        { Name: 'References', Value: '<original-message-id@example.com>' },
      ],
    })
  );
});

test('should not add Headers field when no custom headers provided', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const spy = vi.spyOn((provider as any).client, 'sendEmail').mockImplementation(async () => {
    return {};
  });

  await provider.sendMessage(mockNovuMessage);

  expect(spy).toHaveBeenCalledWith(
    expect.not.objectContaining({
      Headers: expect.anything(),
    })
  );
});

test('should trigger postmark correctly with _passthrough', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const spy = vi.spyOn((provider as any).client, 'sendEmail').mockImplementation(async () => {
    return {};
  });

  await provider.sendMessage(mockNovuMessage, {
    _passthrough: {
      body: {
        From: 'hello@test.com',
      },
    },
  });

  expect(spy).toHaveBeenCalledWith({
    From: 'hello@test.com',
    To: mockNovuMessage.to[0],
    HtmlBody: mockNovuMessage.html,
    TextBody: mockNovuMessage.html,
    Subject: mockNovuMessage.subject,
    Attachments: [
      {
        Name: 'test.txt',
        Content: Buffer.from('test').toString('base64'),
        ContentID: null,
        ContentType: 'text/plain',
      },
    ],
  });
});

test('should send a Postmark-hosted template when _passthrough sets TemplateId', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const sendEmailSpy = vi.spyOn((provider as any).client, 'sendEmail').mockImplementation(async () => ({}));
  const sendTemplateSpy = vi
    .spyOn((provider as any).client, 'sendEmailWithTemplate')
    .mockImplementation(async () => ({ MessageID: 'template-message-id', SubmittedAt: '2026-11-23T00:00:00Z' }));

  const response = await provider.sendMessage(mockNovuMessage, {
    _passthrough: {
      body: {
        TemplateId: 1234567,
        TemplateModel: { firstName: 'Jane' },
        MessageStream: 'outbound',
      },
    },
  });

  expect(sendEmailSpy).not.toHaveBeenCalled();
  expect(sendTemplateSpy).toHaveBeenCalledWith({
    From: mockConfig.from,
    To: mockNovuMessage.to[0],
    TemplateId: 1234567,
    TemplateModel: { firstName: 'Jane' },
    MessageStream: 'outbound',
    Attachments: [
      {
        Name: 'test.txt',
        Content: Buffer.from('test').toString('base64'),
        ContentID: null,
        ContentType: 'text/plain',
      },
    ],
  });
  expect(response.id).toBe('template-message-id');
});

test('should send a Postmark-hosted template by TemplateAlias with an empty TemplateModel by default', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const sendTemplateSpy = vi
    .spyOn((provider as any).client, 'sendEmailWithTemplate')
    .mockImplementation(async () => ({}));

  await provider.sendMessage(mockNovuMessage, {
    _passthrough: { body: { TemplateAlias: 'welcome' } },
  });

  const sent = sendTemplateSpy.mock.calls[0][0] as Record<string, unknown>;
  expect(sent.TemplateAlias).toBe('welcome');
  expect(sent.TemplateModel).toEqual({});
  expect(sent).not.toHaveProperty('HtmlBody');
  expect(sent).not.toHaveProperty('TextBody');
  expect(sent).not.toHaveProperty('Subject');
});

test('should keep using /email for passthrough without a template', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const sendEmailSpy = vi.spyOn((provider as any).client, 'sendEmail').mockImplementation(async () => ({}));
  const sendTemplateSpy = vi.spyOn((provider as any).client, 'sendEmailWithTemplate');

  await provider.sendMessage(mockNovuMessage, {
    _passthrough: { body: { MessageStream: 'broadcast', Tag: 'welcome' } },
  });

  expect(sendTemplateSpy).not.toHaveBeenCalled();
  expect(sendEmailSpy).toHaveBeenCalledWith(
    expect.objectContaining({ MessageStream: 'broadcast', Tag: 'welcome', Subject: mockNovuMessage.subject })
  );
});

test('should get message ID', () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  expect(provider.getMessageId(mockMessage)).toEqual(['883953f4-6105-42a2-a16a-77a8eac79483']);
});

test('should parse postmark webhook', () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const identifier = '883953f4-6105-42a2-a16a-77a8eac79483';
  const currentDateTimestamp = new Date().getTime();
  const { date, ...result } = provider.parseEventBody(mockWebHook, identifier);

  /*
   * Checking difference between current timestamp and timestamp received from result,
   * to be less than 5 seconds
   */
  expect(Math.abs(currentDateTimestamp - new Date(date).getTime())).toBeLessThanOrEqual(5000);

  expect(result).toStrictEqual({
    status: 'delivered',
    externalId: '883953f4-6105-42a2-a16a-77a8eac79483',
    attempts: 1,
    response: '',
    row: mockWebHook,
  });
});

test('should check provider integration correctly', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const spy = vi.spyOn((provider as any).client, 'sendEmail').mockImplementation(async () => {
    return {};
  });

  const response = await provider.checkIntegration(mockNovuMessage);
  expect(spy).toHaveBeenCalled();
  expect(response.success).toBe(true);
});

test('verifies credentials by reading the server, without sending an email', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const getServer = vi.spyOn((provider as any).client, 'getServer').mockResolvedValue({ ID: 1 });
  const sendEmail = vi.spyOn((provider as any).client, 'sendEmail');

  expect((await provider.verifyCredentials()).status).toBe(VerifyCredentialsStatusEnum.VALID);
  expect(getServer).toHaveBeenCalledTimes(1);
  expect(sendEmail).not.toHaveBeenCalled();
});

test('reports an unknown server token as invalid', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  vi.spyOn((provider as any).client, 'getServer').mockRejectedValue(
    new Errors.InvalidAPIKeyError('Request does not contain a valid Server token.', 10, 401)
  );

  expect((await provider.verifyCredentials()).status).toBe(VerifyCredentialsStatusEnum.INVALID);
});

const WEBHOOK_URL = 'https://api.novu.co/v2/inbound-webhooks/delivery-providers/env/integration';

test('adds a delivery webhook with a secret header and returns the secret as the signing key', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const client = (provider as any).client;
  vi.spyOn(client, 'getWebhooks').mockResolvedValue({ Webhooks: [] });
  const post = vi.spyOn((provider as any).http, 'post').mockResolvedValue({ data: { ID: 1 } });

  const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

  expect(result.success).toBe(true);
  const secret = result.configurations?.inboundWebhookSigningKey;
  expect(secret).toMatch(/^[\w-]{40,}$/);
  expect(post.mock.calls[0][0]).toBe('https://api.postmarkapp.com/webhooks');
  // Postmark reads verify only from the query string.
  expect(post.mock.calls[0][2]).toEqual(
    expect.objectContaining({
      params: { verify: false },
      headers: expect.objectContaining({ 'X-Postmark-Server-Token': mockConfig.apiKey }),
    })
  );
  expect(post.mock.calls[0][1]).toEqual(
    expect.objectContaining({
      Url: WEBHOOK_URL,
      MessageStream: 'outbound',
      HttpHeaders: [{ Name: 'X-Novu-Webhook-Secret', Value: secret }],
      Triggers: expect.objectContaining({
        Delivery: { Enabled: true },
        Open: { Enabled: true, PostFirstOpenOnly: false },
      }),
    })
  );
});

test('updates Novu’s existing webhook instead of adding a second one', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  const client = (provider as any).client;
  vi.spyOn(client, 'getWebhooks').mockResolvedValue({ Webhooks: [{ ID: 7, Url: WEBHOOK_URL }] });
  const post = vi.spyOn((provider as any).http, 'post');
  const put = vi.spyOn((provider as any).http, 'put').mockResolvedValue({ data: { ID: 7 } });

  const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

  expect(result.success).toBe(true);
  expect(post).not.toHaveBeenCalled();
  expect(put).toHaveBeenCalledWith(
    'https://api.postmarkapp.com/webhooks/7',
    expect.objectContaining({ Url: WEBHOOK_URL }),
    expect.objectContaining({ params: { verify: false } })
  );
});

test('reports a failure when Postmark refuses to add the webhook', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  vi.spyOn((provider as any).client, 'getWebhooks').mockRejectedValue(
    new Error('Request does not contain a valid Server token')
  );

  const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

  expect(result.success).toBe(false);
  expect(result.configurations).toBeUndefined();
});

test('reports Postmark’s own message when it refuses to add the webhook', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  vi.spyOn((provider as any).client, 'getWebhooks').mockResolvedValue({ Webhooks: [] });
  vi.spyOn((provider as any).http, 'post').mockRejectedValue(
    Object.assign(new Error('Request failed with status code 422'), {
      response: { status: 422, data: { ErrorCode: 1350, Message: "The request must contain a valid 'Url' field." } },
    })
  );

  const result = await provider.autoConfigureInboundWebhook({ webhookUrl: 'http://localhost:3000/hook' });

  expect(result).toEqual({
    success: false,
    message: "Error configuring Postmark webhook: The request must contain a valid 'Url' field.",
  });
});

test('keeps the secret Novu’s webhook already carries, so overlapping runs save the same one', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);
  vi.spyOn((provider as any).client, 'getWebhooks').mockResolvedValue({
    Webhooks: [{ ID: 7, Url: WEBHOOK_URL, HttpHeaders: [{ Name: 'X-Novu-Webhook-Secret', Value: 'kept-secret' }] }],
  });
  const put = vi.spyOn((provider as any).http, 'put').mockResolvedValue({ data: { ID: 7 } });

  const first = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });
  const second = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

  expect(first.configurations?.inboundWebhookSigningKey).toBe('kept-secret');
  expect(second.configurations?.inboundWebhookSigningKey).toBe('kept-secret');
  expect(put.mock.calls[0][1]).toEqual(
    expect.objectContaining({ HttpHeaders: [{ Name: 'X-Novu-Webhook-Secret', Value: 'kept-secret' }] })
  );
});

test('re-adds a deleted webhook with the secret Novu already saved', async () => {
  const provider = new PostmarkEmailProvider({ ...mockConfig, webhookSecret: 'saved-secret' });
  vi.spyOn((provider as any).client, 'getWebhooks').mockResolvedValue({ Webhooks: [] });
  const post = vi.spyOn((provider as any).http, 'post').mockResolvedValue({ data: { ID: 8 } });

  const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

  expect(result.configurations?.inboundWebhookSigningKey).toBe('saved-secret');
  expect(post.mock.calls[0][1]).toEqual(
    expect.objectContaining({ HttpHeaders: [{ Name: 'X-Novu-Webhook-Secret', Value: 'saved-secret' }] })
  );
});

test('makes a new secret when the saved one is empty', async () => {
  const provider = new PostmarkEmailProvider({ ...mockConfig, webhookSecret: '' });
  vi.spyOn((provider as any).client, 'getWebhooks').mockResolvedValue({ Webhooks: [] });
  const post = vi.spyOn((provider as any).http, 'post').mockResolvedValue({ data: { ID: 9 } });

  const result = await provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL });

  const secret = result.configurations?.inboundWebhookSigningKey;
  expect(secret).toMatch(/^[\w-]{40,}$/);
  expect(post.mock.calls[0][1]).toEqual(
    expect.objectContaining({ HttpHeaders: [{ Name: 'X-Novu-Webhook-Secret', Value: secret }] })
  );
});

test('overlapping first setups send and save the same secret', async () => {
  const runs = [new PostmarkEmailProvider(mockConfig), new PostmarkEmailProvider(mockConfig)].map((provider) => {
    // A webhook added by hand, without a secret, and nothing saved yet: each run has to pick the secret itself.
    vi.spyOn((provider as any).client, 'getWebhooks').mockResolvedValue({ Webhooks: [{ ID: 7, Url: WEBHOOK_URL }] });
    const put = vi.spyOn((provider as any).http, 'put').mockResolvedValue({ data: { ID: 7 } });

    return { provider, put };
  });

  const [first, second] = await Promise.all(
    runs.map(({ provider }) => provider.autoConfigureInboundWebhook({ webhookUrl: WEBHOOK_URL }))
  );

  const secret = first.configurations?.inboundWebhookSigningKey;
  expect(secret).toMatch(/^[\w-]{40,}$/);
  expect(second.configurations?.inboundWebhookSigningKey).toBe(secret);
  for (const { put } of runs) {
    expect(put.mock.calls[0][1]).toEqual(
      expect.objectContaining({ HttpHeaders: [{ Name: 'X-Novu-Webhook-Secret', Value: secret }] })
    );
  }
});

test('gives each integration and token its own first-setup secret', async () => {
  const secretFor = async (apiKey: string, webhookUrl: string) => {
    const provider = new PostmarkEmailProvider({ ...mockConfig, apiKey });
    vi.spyOn((provider as any).client, 'getWebhooks').mockResolvedValue({ Webhooks: [] });
    vi.spyOn((provider as any).http, 'post').mockResolvedValue({ data: { ID: 1 } });

    return (await provider.autoConfigureInboundWebhook({ webhookUrl })).configurations?.inboundWebhookSigningKey;
  };

  const base = await secretFor('token-a', WEBHOOK_URL);
  expect(await secretFor('token-b', WEBHOOK_URL)).not.toBe(base);
  expect(await secretFor('token-a', `${WEBHOOK_URL}-other`)).not.toBe(base);
  // Not the token itself, which Novu already holds encrypted elsewhere.
  expect(base).not.toContain('token-a');
});

test('accepts webhook events when no secret is stored', async () => {
  const provider = new PostmarkEmailProvider(mockConfig);

  expect((await provider.verifySignature({ rawBody: '{}', headers: {} })).success).toBe(true);
});

test('checks the secret header once a secret is stored', async () => {
  const provider = new PostmarkEmailProvider({ ...mockConfig, webhookSecret: 's3cret-value' });

  expect(
    (await provider.verifySignature({ rawBody: '{}', headers: { 'x-novu-webhook-secret': 's3cret-value' } })).success
  ).toBe(true);
  expect(
    (await provider.verifySignature({ rawBody: '{}', headers: { 'x-novu-webhook-secret': 'wrong' } })).success
  ).toBe(false);
  expect((await provider.verifySignature({ rawBody: '{}', headers: {} })).success).toBe(false);
});
