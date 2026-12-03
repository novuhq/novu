import { createHmac, timingSafeEqual } from 'crypto';
import nock from 'nock';
import { describe, expect, test, vi } from 'vitest';
import { MailgunEmailProvider } from './mailgun.provider';

vi.mock('crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('crypto')>();

  return { ...actual, timingSafeEqual: vi.fn(actual.timingSafeEqual) };
});

const mockConfig = {
  apiKey: 'SG.1234',
  domain: 'test.com',
  username: 'api',
  from: 'test@test.com',
  senderName: 'Novu Mailgun test',
};

const mockNovuMessage = {
  to: ['test@test2.com'],
  subject: 'test subject',
  html: '<div> Mail Content </div>',
  attachments: [{ mime: 'text/plain', file: Buffer.from('dGVzdA=='), name: 'test.txt' }],
};

test('should trigger mailgun correctly', async () => {
  const provider = new MailgunEmailProvider(mockConfig);

  const api = nock('https://api.mailgun.net');

  api.post('/v3/test.com/messages').reply(200, {
    message: 'Queued. Thank you.',
    id: '<20111114174239.25659.5817@samples.mailgun.org>',
  });

  await provider.sendMessage(mockNovuMessage);

  expect(api.isDone()).toBeTruthy();
  api.done();
});

test('should forward custom headers as h: prefixed fields', async () => {
  const provider = new MailgunEmailProvider(mockConfig);

  const api = nock('https://api.mailgun.net');

  api
    .post('/v3/test.com/messages', (body) => {
      expect(body.includes('name="h:In-Reply-To"')).toBeTruthy();
      expect(body.includes('name="h:References"')).toBeTruthy();

      return true;
    })
    .reply(200, {
      message: 'Queued. Thank you.',
      id: '<20111114174239.25659.5817@samples.mailgun.org>',
    });

  await provider.sendMessage({
    ...mockNovuMessage,
    headers: {
      'In-Reply-To': '<original-message-id@example.com>',
      References: '<original-message-id@example.com>',
    },
  });

  expect(api.isDone()).toBeTruthy();
  api.done();
});

test('should trigger mailgun correctly with custom baseUrl', async () => {
  const provider = new MailgunEmailProvider({
    ...mockConfig,
    baseUrl: 'https://api.eu.mailgun.net',
  });

  const api = nock('https://api.eu.mailgun.net');

  api
    .post('/v3/test.com/messages', (body) => {
      expect(body.includes('name="o:tag"')).toBeTruthy();

      return true;
    })
    .reply(200, {
      message: 'Queued. Thank you.',
      id: '<20111114174239.25659.5817@samples.mailgun.org>',
    });

  await provider.sendMessage(mockNovuMessage, {
    oTag: ['test'],
  });

  expect(api.isDone()).toBeTruthy();
  api.done();
});

describe('verifySignature', () => {
  const webhookSigningKey = 'signing-key';
  const timestamp = '1700000000';
  const token = 'event-token';
  const validSignature = createHmac('sha256', webhookSigningKey)
    .update(timestamp + token)
    .digest('hex');
  const provider = new MailgunEmailProvider({ ...mockConfig, webhookSigningKey });

  const verify = (signature: string) =>
    provider.verifySignature({ rawBody: '', body: { signature: { timestamp, token, signature } } });

  test('accepts the signature Mailgun computed, comparing it in constant time', async () => {
    vi.mocked(timingSafeEqual).mockClear();

    expect((await verify(validSignature)).success).toBe(true);
    expect(timingSafeEqual).toHaveBeenCalledOnce();
  });

  test('refuses a wrong signature of the same length', async () => {
    const wrongSignature = `${validSignature.slice(0, -1)}${validSignature.endsWith('0') ? '1' : '0'}`;

    expect(await verify(wrongSignature)).toEqual({
      success: false,
      message: 'Mailgun signature verification failed',
    });
  });

  test('refuses a signature of a different length without throwing', async () => {
    expect(await verify(validSignature.slice(0, -2))).toEqual({
      success: false,
      message: 'Mailgun signature verification failed',
    });
    expect(await verify(`${validSignature}00`)).toEqual({
      success: false,
      message: 'Mailgun signature verification failed',
    });
  });
});

describe('verifySignature with a signature that is not a string', () => {
  const provider = new MailgunEmailProvider({ ...mockConfig, webhookSigningKey: 'signing-key' });
  const hugeArrayLike = { length: 256 * 1024 * 1024 };

  test('refuses it without allocating memory for it', async () => {
    const before = process.memoryUsage().arrayBuffers;

    const result = await provider.verifySignature({
      rawBody: '',
      body: { signature: { timestamp: '1700000000', token: 'event-token', signature: hugeArrayLike } },
    });

    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(16 * 1024 * 1024);
    expect(result.success).toBe(false);
  });
});
