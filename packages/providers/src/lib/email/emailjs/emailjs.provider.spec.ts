import * as dns from 'node:dns';
import { CheckIntegrationResponseEnum, IEmailOptions, ISendMessageSuccessResponse } from '@novu/stateless';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { IEmailJsConfig } from './emailjs.config';
import { EmailJsProvider } from './emailjs.provider';

const mockConfig = {
  from: 'test',
  host: '93.184.216.34',
  port: 587,
} as IEmailJsConfig;

const mockNovuMessage = {
  to: ['test@test1.com', 'test@test2.com'],
  subject: 'test subject',
  html: '<div> Mail Content </div>',
  text: 'Mail Content',
  from: 'test@test.com',
  attachments: [{ mime: 'text/plain', file: Buffer.from('dGVzdA=='), name: 'test.txt' }],
} as IEmailOptions;

test('should trigger emailjs with expected parameters', async () => {
  const provider = new EmailJsProvider(mockConfig);
  const spy = vi.spyOn(provider, 'sendMessage').mockImplementation(async () => {
    return {
      id: 'message-id',
      date: '12/01/2020',
    } as ISendMessageSuccessResponse;
  });

  const response = await provider.sendMessage(mockNovuMessage);

  expect(spy).toHaveBeenCalled();
  expect(spy).toHaveBeenCalledWith({
    to: mockNovuMessage.to,
    subject: mockNovuMessage.subject,
    html: mockNovuMessage.html,
    text: mockNovuMessage.text,
    from: mockNovuMessage.from,
    attachments: [
      {
        mime: 'text/plain',
        file: Buffer.from('dGVzdA=='),
        name: 'test.txt',
      },
    ],
  });
  expect(response).not.toBeNull();
  expect(response.date).toBe('12/01/2020');
  expect(response.id).toBe('message-id');
});

test('should trigger emailjs checkIntegration correctly', async () => {
  const provider = new EmailJsProvider(mockConfig);
  const spy = vi.spyOn(provider, 'checkIntegration').mockImplementation(async () => {
    return {
      success: true,
      message: 'Integrated successfully!',
      code: CheckIntegrationResponseEnum.SUCCESS,
    };
  });

  const response = await provider.checkIntegration(mockNovuMessage);

  expect(spy).toHaveBeenCalled();
  expect(response.success).toBeTruthy();
  expect(response.message).toEqual('Integrated successfully!');
  expect(response.code).toEqual(CheckIntegrationResponseEnum.SUCCESS);
});

test('strips local file paths and streams from passthrough attachments', async () => {
  const sendAsync = vi.fn(async (message: { header: Record<string, unknown> }) => ({
    header: { 'message-id': 'id', date: 'now' },
    message,
  }));
  const MessageCtor = vi.fn(function (this: { header: unknown }, header: unknown) {
    this.header = header;
  });
  vi.doMock('emailjs', () => ({
    SMTPClient: vi.fn(function () {
      return { sendAsync };
    }),
    Message: MessageCtor,
  }));

  const provider = new EmailJsProvider(mockConfig);
  await provider.sendMessage(mockNovuMessage as never, {
    _passthrough: {
      body: {
        attachment: [
          { name: 'leak.txt', path: '/etc/passwd' },
          { name: 'stream.txt', stream: { readable: true } },
          { data: '<p>x</p>', alternative: { path: '/etc/hosts', related: [{ path: '/proc/self/environ' }] } },
        ],
      },
    },
  });

  const header = MessageCtor.mock.calls[0][0] as { attachment: Record<string, unknown>[] };
  const serialized = JSON.stringify(header.attachment);
  expect(serialized).not.toContain('/etc/passwd');
  expect(serialized).not.toContain('/etc/hosts');
  expect(serialized).not.toContain('/proc/self/environ');
  expect(header.attachment.some((attachment) => 'stream' in attachment)).toBe(false);
  expect(header.attachment.some((attachment) => attachment.name === 'leak.txt')).toBe(true);

  vi.doUnmock('emailjs');
});

describe('outbound target', () => {
  const SMTPClient = vi.fn(function () {
    return { sendAsync: async () => ({ header: { 'message-id': 'id', date: 'now' } }) };
  });

  function send(config: Partial<IEmailJsConfig>) {
    return new EmailJsProvider({ from: 'test', port: 587, ...config } as IEmailJsConfig).sendMessage(mockNovuMessage);
  }

  beforeEach(() => {
    vi.stubEnv('NOVU_SAFE_OUTBOUND_ALLOW', '');
    vi.stubEnv('NOVU_SAFE_OUTBOUND_TEST_ALLOW_IPS', '');
    SMTPClient.mockClear();
    vi.doMock('emailjs', () => ({ SMTPClient, Message: vi.fn() }));
    vi.spyOn(dns.promises, 'lookup').mockImplementation((async (hostname: string) => [
      { address: hostname === 'private.example.test' ? '10.0.0.5' : '93.184.216.34', family: 4 },
    ]) as never);
  });

  afterEach(() => {
    vi.doUnmock('emailjs');
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
  });

  test.each(['127.0.0.1', '10.0.0.1', '169.254.169.254', 'localhost', 'private.example.test', undefined])(
    'does not connect to %s',
    async (host) => {
      await expect(send({ host })).rejects.toThrow();
      expect(SMTPClient).not.toHaveBeenCalled();
    }
  );

  test('connects to the checked address and keeps the hostname for TLS', async () => {
    await send({ host: 'smtp.example.com', port: 465, secure: true });

    expect(SMTPClient).toHaveBeenCalledWith(
      expect.objectContaining({ host: '93.184.216.34', port: 465, ssl: { servername: 'smtp.example.com' } })
    );
  });

  test('does not send an IP address as the TLS server name', async () => {
    await send({ host: '93.184.216.34', port: 465, secure: true });

    expect(SMTPClient).toHaveBeenCalledWith(expect.objectContaining({ host: '93.184.216.34', ssl: true }));
  });

  test.each([
    [false, 25],
    [true, 465],
  ])('uses the default port when none is configured (secure: %s)', async (secure, port) => {
    await send({ host: 'smtp.example.com', port: Number.NaN, secure });

    expect(SMTPClient).toHaveBeenCalledWith(expect.objectContaining({ port }));
  });
});
