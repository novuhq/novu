import { CheckIntegrationResponseEnum, IEmailOptions, ISendMessageSuccessResponse } from '@novu/stateless';
import { expect, test, vi } from 'vitest';
import { IEmailJsConfig } from './emailjs.config';
import { EmailJsProvider } from './emailjs.provider';

const mockConfig = {
  from: 'test',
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
