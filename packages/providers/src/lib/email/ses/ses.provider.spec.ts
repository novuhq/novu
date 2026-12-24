import { GetAccountCommand, SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';
import { EmailEventStatusEnum, VerifyCredentialsStatusEnum } from '@novu/stateless';
import nodemailer from 'nodemailer';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SES_VERIFY_RECIPIENT, SESEmailProvider } from './ses.provider';

// Restore spies between tests so each `vi.spyOn(SESv2Client.prototype, 'send')` starts with a
// fresh call history. Without this, repeated spyOn calls share one accumulating mock and
// `spy.mock.calls[0]` leaks the first test's invocation into every later test.
afterEach(() => {
  vi.restoreAllMocks();
});

// Stub sns-validator so URL/structure tests don't perform real HTTPS cert downloads.
// Tests assert the URL was either rejected before reaching the validator (Invalid AWS
// certificate URL) or reached it and surfaced this stub error.
vi.mock('sns-validator', () => ({
  default: class {
    validate(_msg: unknown, cb: (err: Error | null) => void) {
      cb(new Error('stubbed validator: signature not checked in unit tests'));
    }
  },
}));

const mockConfig = {
  region: 'us-east-1',
  senderName: 'Test',
  accessKeyId: 'TEST',
  from: 'test@test.com',
  secretAccessKey: 'TEST',
};

const mockNovuMessage = {
  to: ['test@test2.com'],
  replyTo: 'test@test1.com',
  subject: 'test subject',
  html: '<div> Mail Content </div>',
  attachments: [{ mime: 'text/plain', file: Buffer.from('test'), name: 'test.txt' }],
};

const mockSESMessage = {
  eventType: 'Delivery',
  Message: JSON.stringify({
    eventType: 'Delivery',
    mail: {
      timestamp: '2016-10-19T23:20:52.240Z',
      messageId: 'EXAMPLE7c191be45-e9aedb9a-02f9-4d12-a87d-dd0099a07f8a-000000',
      sourceArn: 'arn:aws:ses:us-east-1:123456789012:identity/sender@example.com',
    },
  }),
  Type: 'Notification',
  mail: {
    timestamp: '2016-10-19T23:20:52.240Z',
    source: 'sender@example.com',
    sourceArn: 'arn:aws:ses:us-east-1:123456789012:identity/sender@example.com',
    sendingAccountId: '123456789012',
    messageId: 'EXAMPLE7c191be45-e9aedb9a-02f9-4d12-a87d-dd0099a07f8a-000000',
    destination: ['recipient@example.com'],
    headersTruncated: false,
    headers: [
      {
        name: 'From',
        value: 'sender@example.com',
      },
      {
        name: 'To',
        value: 'recipient@example.com',
      },
      {
        name: 'Subject',
        value: 'Message sent from Amazon SES',
      },
      {
        name: 'MIME-Version',
        value: '1.0',
      },
      {
        name: 'Content-Type',
        value: 'text/html; charset=UTF-8',
      },
      {
        name: 'Content-Transfer-Encoding',
        value: '7bit',
      },
    ],
    commonHeaders: {
      from: ['sender@example.com'],
      to: ['recipient@example.com'],
      messageId: 'EXAMPLE7c191be45-e9aedb9a-02f9-4d12-a87d-dd0099a07f8a-000000',
      subject: 'Message sent from Amazon SES',
    },
    tags: {
      'ses:configuration-set': ['ConfigSet'],
      'ses:source-ip': ['192.0.2.0'],
      'ses:from-domain': ['example.com'],
      'ses:caller-identity': ['ses_user'],
      'ses:outgoing-ip': ['192.0.2.0'],
      myCustomTag1: ['myCustomTagValue1'],
      myCustomTag2: ['myCustomTagValue2'],
    },
  },
  delivery: {
    timestamp: '2016-10-19T23:21:04.133Z',
    processingTimeMillis: 11893,
    recipients: ['recipient@example.com'],
    smtpResponse: '250 2.6.0 Message received',
    reportingMTA: 'mta.example.com',
  },
};

test('should trigger ses library correctly', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => {
    return mockResponse as any;
  });

  const provider = new SESEmailProvider(mockConfig);
  const response = await provider.sendMessage(mockNovuMessage);

  const bufferArray = spy.mock.calls[0][0].input['Content']['Raw']['Data'];
  const buffer = Buffer.from(bufferArray);
  const emailContent = buffer.toString();

  expect(spy).toHaveBeenCalled();
  expect(emailContent.includes('Reply-To: test@test1.com')).toBe(true);
  expect(response.id).toEqual('<mock-message-id@email.amazonses.com>');
});

test('should forward custom headers in raw email content', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => {
    return mockResponse as any;
  });

  const provider = new SESEmailProvider(mockConfig);
  await provider.sendMessage({
    ...mockNovuMessage,
    headers: {
      'In-Reply-To': '<original-message-id@example.com>',
      References: '<original-message-id@example.com>',
    },
  });

  const bufferArray = spy.mock.calls[0][0].input['Content']['Raw']['Data'];
  const emailContent = Buffer.from(bufferArray).toString();

  expect(spy).toHaveBeenCalled();
  expect(emailContent.includes('In-Reply-To: <original-message-id@example.com>')).toBe(true);
  expect(emailContent.includes('References: <original-message-id@example.com>')).toBe(true);
});

test('should forward custom MIME alternatives in raw email content', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => {
    return mockResponse as any;
  });

  const provider = new SESEmailProvider(mockConfig);
  await provider.sendMessage({
    ...mockNovuMessage,
    alternatives: [
      {
        contentType: 'text/vnd.google.email-reaction+json',
        content: JSON.stringify({ version: 1, emoji: '👀' }),
      },
    ],
  });

  const bufferArray = spy.mock.calls[0][0].input['Content']['Raw']['Data'];
  const emailContent = Buffer.from(bufferArray).toString();

  expect(spy).toHaveBeenCalled();
  expect(emailContent.includes('Content-Type: text/vnd.google.email-reaction+json')).toBe(true);
});

test('should trigger ses library correctly with _passthrough', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => {
    return mockResponse as any;
  });

  const provider = new SESEmailProvider(mockConfig);
  const response = await provider.sendMessage(mockNovuMessage, {
    _passthrough: {
      body: {
        subject: 'test subject _passthrough',
      },
    },
  });

  const bufferArray = spy.mock.calls[0][0].input['Content']['Raw']['Data'];
  const buffer = Buffer.from(bufferArray);
  const emailContent = buffer.toString();

  expect(spy).toHaveBeenCalled();
  expect(emailContent.includes('Subject: test subject _passthrough')).toBe(true);
  expect(response.id).toEqual('<mock-message-id@email.amazonses.com>');
});

test('should apply ConfigurationSetName when configurationSetName is set', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => {
    return mockResponse as any;
  });

  const provider = new SESEmailProvider({ ...mockConfig, configurationSetName: 'my-config-set' });
  await provider.sendMessage(mockNovuMessage);

  expect(spy).toHaveBeenCalled();
  expect(spy.mock.calls[0][0].input['ConfigurationSetName']).toEqual('my-config-set');
});

test('should not set ConfigurationSetName when configurationSetName is absent', async () => {
  const mockResponse = { MessageId: 'mock-message-id' };
  const spy = vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => {
    return mockResponse as any;
  });

  const provider = new SESEmailProvider(mockConfig);
  await provider.sendMessage(mockNovuMessage);

  expect(spy).toHaveBeenCalled();
  expect(spy.mock.calls[0][0].input['ConfigurationSetName']).toBeUndefined();
});

describe('getMessageId', () => {
  test('should return messageId when body is valid', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const messageId = provider.getMessageId(mockSESMessage);
    expect(messageId).toEqual([`<${mockSESMessage.mail.messageId}@email.amazonses.com>`]);
  });

  // The inbound webhook looks the message up by the id stored at send time, so the id rebuilt from
  // the webhook body has to equal the one sendMessage returned for the same SES message.
  test.each(['us-east-1', 'eu-west-1'])('should rebuild the id sendMessage returned in %s', async (region) => {
    const mockResponse = { MessageId: mockSESMessage.mail.messageId };
    vi.spyOn(SESv2Client.prototype, 'send').mockImplementation(async () => {
      return mockResponse as any;
    });

    const provider = new SESEmailProvider({ ...mockConfig, region });
    const sent = await provider.sendMessage(mockNovuMessage);

    expect(provider.getMessageId(mockSESMessage)).toEqual([sent.id]);
  });

  test('should return undefined when event body is undefined', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const messageId = provider.parseEventBody(undefined, 'test');
    expect(messageId).toBeUndefined();
  });

  test('should return undefined when event body is empty', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const messageId = provider.parseEventBody([], 'test');
    expect(messageId).toBeUndefined();
  });
});

describe('parseEventBody', () => {
  test('should return IEmailEventBody object when body is valid', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const eventBody = provider.parseEventBody(mockSESMessage, 'test');
    const dateISO = new Date(mockSESMessage.mail.timestamp).toISOString();
    expect(eventBody).toEqual({
      status: EmailEventStatusEnum.DELIVERED,
      date: dateISO,
      externalId: mockSESMessage.mail.messageId,
      attempts: undefined,
      response: undefined,
      row: JSON.stringify(mockSESMessage),
    });
  });

  test('should return undefined when event body is undefined', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const eventBody = provider.parseEventBody(undefined, 'test');
    expect(eventBody).toBeUndefined();
  });

  test('should return undefined when status is unrecognized', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const messageId = provider.parseEventBody({ event: 'not-real-event' }, 'test');
    expect(messageId).toBeUndefined();
  });
});

describe('Certificate URL Security Validation', () => {
  const createMockSnsMessage = (signingCertUrl: string) => ({
    Type: 'Notification',
    MessageId: 'test-message-id',
    TopicArn: 'arn:aws:sns:us-east-1:123456789012:test-topic',
    Timestamp: new Date().toISOString(),
    SignatureVersion: '1',
    Signature: 'mock-signature',
    SigningCertURL: signingCertUrl,
    Message: 'mock-message',
  });

  test('should accept valid AWS SNS certificate URLs', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const validUrls = [
      'https://sns.amazonaws.com/SimpleNotificationService-abc123.pem',
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc123.pem',
      'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-def456.pem',
      'https://sns.ap-southeast-2.amazonaws.com/SimpleNotificationService-ghi789.pem',
      'https://sns.us-gov-west-1.amazonaws.com/SimpleNotificationService-jkl012.pem',
    ];

    for (const url of validUrls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).not.toContain('Invalid AWS certificate URL');
    }
  });

  test('should reject S3-hosted certificate URLs (the disclosed bypass)', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const s3Urls = [
      'https://s3.amazonaws.com/sns-certificates/SimpleNotificationService-abc123.pem',
      'https://s3.amazonaws.com/attacker-bucket/fake-cert.pem',
      'https://s3.amazonaws.com/any-bucket/SimpleNotificationService-xyz.pem',
    ];

    for (const url of s3Urls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid AWS certificate URL');
    }
  });

  test('should reject SNS hosts with non-canonical paths (path-pinning)', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const badPathUrls = [
      'https://sns.us-east-1.amazonaws.com/cert.pem',
      'https://sns.us-east-1.amazonaws.com/random.pem',
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc123.pem.evil',
      'https://sns.us-east-1.amazonaws.com/foo/SimpleNotificationService-abc.pem',
      'https://sns.amazonaws.com/SimpleNotificationService-abc.pem.txt',
    ];

    for (const url of badPathUrls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid AWS certificate URL');
    }
  });

  test('should reject malicious certificate URLs with subdomain injection', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const maliciousUrls = [
      'https://sns.evil.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.malicious-site.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.attacker.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.amazonaws.com.evil.com/SimpleNotificationService-abc.pem',
      'https://evil.sns.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://amazonaws.com.evil.com/SimpleNotificationService-abc.pem',
    ];

    for (const url of maliciousUrls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid AWS certificate URL');
    }
  });

  test('should reject non-HTTPS certificate URLs', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const insecureUrls = [
      'http://sns.amazonaws.com/SimpleNotificationService-abc.pem',
      'ftp://sns.amazonaws.com/SimpleNotificationService-abc.pem',
      'sns.amazonaws.com/SimpleNotificationService-abc.pem',
    ];

    for (const url of insecureUrls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid AWS certificate URL');
    }
  });

  test('should reject certificate URLs from non-AWS domains', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const nonAwsUrls = [
      'https://evil.com/sns.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://example.com/SimpleNotificationService-abc.pem',
      'https://sns.fake-aws.com/SimpleNotificationService-abc.pem',
      'https://amazonaws.evil.com/SimpleNotificationService-abc.pem',
    ];

    for (const url of nonAwsUrls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid AWS certificate URL');
    }
  });

  test('should validate regional SNS endpoints correctly', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const regionalUrls = [
      'https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.us-west-2.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.eu-central-1.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.ap-northeast-1.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.ca-central-1.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.us-gov-east-1.amazonaws.com/SimpleNotificationService-abc.pem',
    ];

    for (const url of regionalUrls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).not.toContain('Invalid AWS certificate URL');
    }
  });

  test('should reject invalid regional patterns', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const invalidRegionalUrls = [
      'https://sns.invalid-region.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.us-east-99.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.evil-central-1.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns..amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.us-.amazonaws.com/SimpleNotificationService-abc.pem',
      'https://sns.-east-1.amazonaws.com/SimpleNotificationService-abc.pem',
    ];

    for (const url of invalidRegionalUrls) {
      const result = await provider.verifySignature({
        rawBody: null,
        body: createMockSnsMessage(url),
        headers: { 'x-amz-sns-message-type': 'Notification' },
      });

      expect(result.success).toBe(false);
      expect(result.message).toContain('Invalid AWS certificate URL');
    }
  });

  test('should accept SignatureVersion 2 (RSA-SHA256)', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const result = await provider.verifySignature({
      rawBody: null,
      body: {
        ...createMockSnsMessage('https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc.pem'),
        SignatureVersion: '2',
      },
      headers: { 'x-amz-sns-message-type': 'Notification' },
    });

    // URL passed; rejection comes from the stubbed sns-validator, not from version check.
    expect(result.success).toBe(false);
    expect(result.message).not.toContain('Unsupported signature version');
    expect(result.message).not.toContain('Invalid AWS certificate URL');
  });

  test('should reject unsupported SignatureVersion values', async () => {
    const provider = new SESEmailProvider(mockConfig);
    const result = await provider.verifySignature({
      rawBody: null,
      body: {
        ...createMockSnsMessage('https://sns.us-east-1.amazonaws.com/SimpleNotificationService-abc.pem'),
        SignatureVersion: '99',
      },
      headers: { 'x-amz-sns-message-type': 'Notification' },
    });

    expect(result.success).toBe(false);
    expect(result.message).toContain('Unsupported signature version');
  });
});

describe('verifyCredentials', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const awsError = (name: string, httpStatusCode: number, message = name) =>
    Object.assign(new Error(message), { name, $metadata: { httpStatusCode } });

  test('sends a test email from the From address to the SES mailbox simulator', async () => {
    const send = vi.spyOn(SESv2Client.prototype, 'send').mockResolvedValue({} as never);
    const provider = new SESEmailProvider({ ...mockConfig, configurationSetName: 'novu-tracking' });

    expect((await provider.verifyCredentials()).status).toBe(VerifyCredentialsStatusEnum.VALID);
    expect(send).toHaveBeenCalledTimes(1);

    const command = send.mock.calls[0][0] as SendEmailCommand;
    expect(command).toBeInstanceOf(SendEmailCommand);
    expect(command.input.FromEmailAddress).toBe(mockConfig.from);
    expect(command.input.Destination?.ToAddresses).toEqual([SES_VERIFY_RECIPIENT]);
    expect(command.input.ConfigurationSetName).toBe('novu-tracking');
  });

  test('says which identity is missing when SES refuses an unverified sender', async () => {
    vi.spyOn(SESv2Client.prototype, 'send').mockRejectedValue(
      awsError(
        'MessageRejected',
        400,
        'Email address is not verified. The following identities failed the check in region US-EAST-1: test@test.com'
      ) as never
    );
    const provider = new SESEmailProvider(mockConfig);
    const result = await provider.verifyCredentials();

    expect(result.status).toBe(VerifyCredentialsStatusEnum.INVALID);
    expect(result.message).toBe(
      'test@test.com isn’t a verified identity in SES in us-east-1. Verify the address or its domain in that region, then check again.'
    );
  });

  test.each([
    ['UnrecognizedClientException', 403, VerifyCredentialsStatusEnum.INVALID],
    ['SignatureDoesNotMatch', 403, VerifyCredentialsStatusEnum.INVALID],
    // The key is known but can't send, so every real send would fail too.
    ['AccessDeniedException', 403, VerifyCredentialsStatusEnum.INVALID],
    ['MailFromDomainNotVerifiedException', 400, VerifyCredentialsStatusEnum.INVALID],
    ['SendingPausedException', 400, VerifyCredentialsStatusEnum.INVALID],
    ['AccountSuspendedException', 400, VerifyCredentialsStatusEnum.INVALID],
    ['TooManyRequestsException', 429, VerifyCredentialsStatusEnum.UNREACHABLE],
    ['BadRequestException', 400, VerifyCredentialsStatusEnum.INCONCLUSIVE],
  ])('reports %s as %s', async (name, httpStatusCode, expected) => {
    vi.spyOn(SESv2Client.prototype, 'send').mockRejectedValue(awsError(name, httpStatusCode) as never);
    const provider = new SESEmailProvider(mockConfig);

    expect((await provider.verifyCredentials()).status).toBe(expected);
  });

  test('names a configuration set SES doesn’t have', async () => {
    vi.spyOn(SESv2Client.prototype, 'send').mockRejectedValue(awsError('NotFoundException', 404) as never);
    const provider = new SESEmailProvider({ ...mockConfig, configurationSetName: 'novu-tracking' });
    const result = await provider.verifyCredentials();

    expect(result.status).toBe(VerifyCredentialsStatusEnum.INVALID);
    expect(result.message).toContain('novu-tracking');
  });

  test('never passes AWS’s own error text to the user', async () => {
    vi.spyOn(SESv2Client.prototype, 'send').mockRejectedValue(
      awsError('MessageRejected', 400, 'Something AWS said with arn:aws:iam::123456789012:user/x') as never
    );
    const result = await new SESEmailProvider(mockConfig).verifyCredentials();

    expect(result.status).toBe(VerifyCredentialsStatusEnum.INVALID);
    expect(result.message).not.toContain('arn:aws');
  });

  describe('without a From address', () => {
    test('reads the account to check the key alone', async () => {
      const send = vi.spyOn(SESv2Client.prototype, 'send').mockResolvedValue({} as never);
      const provider = new SESEmailProvider({ ...mockConfig, from: '' });

      expect((await provider.verifyCredentials()).status).toBe(VerifyCredentialsStatusEnum.VALID);
      expect(send.mock.calls[0][0]).toBeInstanceOf(GetAccountCommand);
    });

    test('takes a send-only key AWS knows as valid', async () => {
      vi.spyOn(SESv2Client.prototype, 'send').mockRejectedValue(awsError('AccessDeniedException', 403) as never);
      const provider = new SESEmailProvider({ ...mockConfig, from: '' });

      expect((await provider.verifyCredentials()).status).toBe(VerifyCredentialsStatusEnum.VALID);
    });
  });
});

describe('SMTP credentials', () => {
  const smtpConfig = {
    region: 'eu-west-1',
    senderName: 'Test',
    from: 'test@test.com',
    authMethod: 'smtp' as const,
    user: 'smtp-user',
    password: 'smtp-password',
  };

  function mockTransport(overrides: Partial<Record<'sendMail' | 'verify', ReturnType<typeof vi.fn>>> = {}) {
    const transport = {
      sendMail: vi.fn().mockResolvedValue({ messageId: '<local@test>', response: '250 Ok 0102abc-def-000000' }),
      verify: vi.fn().mockResolvedValue(true),
      close: vi.fn(),
      ...overrides,
    };
    const createTransport = vi.spyOn(nodemailer, 'createTransport').mockReturnValue(transport as never);

    return { transport, createTransport };
  }

  const smtpError = (responseCode: number, response: string, code = 'EMESSAGE') =>
    Object.assign(new Error(response), { responseCode, response, code });

  test('sends through the region’s SES SMTP endpoint over required TLS, not the SES API', async () => {
    const api = vi.spyOn(SESv2Client.prototype, 'send');
    const { transport, createTransport } = mockTransport();

    const response = await new SESEmailProvider(smtpConfig).sendMessage(mockNovuMessage);

    expect(api).not.toHaveBeenCalled();
    expect(createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: 'email-smtp.eu-west-1.amazonaws.com',
        port: 587,
        secure: false,
        requireTLS: true,
        auth: { user: 'smtp-user', pass: 'smtp-password' },
        disableFileAccess: true,
        disableUrlAccess: true,
      })
    );
    expect(transport.sendMail).toHaveBeenCalledTimes(1);
    expect(transport.close).toHaveBeenCalled();
    // SES's own ID from the SMTP reply, in the form its delivery events are matched by
    expect(response.id).toBe('<0102abc-def-000000@eu-west-1.amazonses.com>');
  });

  test('matches delivery events to the ID stored for an SMTP send', async () => {
    mockTransport({
      sendMail: vi.fn().mockResolvedValue({ messageId: '<local@test>', response: '250 Ok EXAMPLE-000000' }),
    });
    const provider = new SESEmailProvider({ ...smtpConfig, region: 'us-east-1' });
    const { id } = await provider.sendMessage(mockNovuMessage);
    const event = {
      Type: 'Notification',
      Message: JSON.stringify({ eventType: 'Delivery', mail: { messageId: 'EXAMPLE-000000' } }),
    };

    expect(provider.getMessageId(event)).toEqual([id]);
  });

  test('applies the configuration set with SES’s SMTP header', async () => {
    const { transport } = mockTransport();

    await new SESEmailProvider({ ...smtpConfig, configurationSetName: 'novu-tracking' }).sendMessage(mockNovuMessage);

    const options = transport.sendMail.mock.calls[0][0];
    expect(options.headers).toEqual({ 'X-SES-CONFIGURATION-SET': 'novu-tracking' });
    expect(options.ses).toBeUndefined();
  });

  test('sends to a Mail Manager SMTP endpoint it is given', async () => {
    const { createTransport } = mockTransport();
    const host = 'inp-abc123.fips.wmjb.mail-manager-smtp.amazonaws.com';

    await new SESEmailProvider({ ...smtpConfig, host }).sendMessage(mockNovuMessage);

    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({ host }));
  });

  test('refuses to send to a host that isn’t an AWS SMTP endpoint', async () => {
    const { createTransport } = mockTransport();

    await expect(
      new SESEmailProvider({ ...smtpConfig, host: 'smtp.attacker.com' }).sendMessage(mockNovuMessage)
    ).rejects.toThrow('not an Amazon SES or Mail Manager SMTP endpoint');
    expect(createTransport).not.toHaveBeenCalled();
  });

  describe('verifyCredentials', () => {
    test('sends a test email to the SES mailbox simulator over SMTP', async () => {
      const { transport } = mockTransport();

      const result = await new SESEmailProvider({
        ...smtpConfig,
        configurationSetName: 'novu-tracking',
      }).verifyCredentials();

      expect(result.status).toBe(VerifyCredentialsStatusEnum.VALID);
      expect(transport.sendMail).toHaveBeenCalledWith(
        expect.objectContaining({
          from: 'test@test.com',
          to: SES_VERIFY_RECIPIENT,
          headers: { 'X-SES-CONFIGURATION-SET': 'novu-tracking' },
        })
      );
    });

    test('only logs in without a From address', async () => {
      const { transport } = mockTransport();

      expect((await new SESEmailProvider({ ...smtpConfig, from: '' }).verifyCredentials()).status).toBe(
        VerifyCredentialsStatusEnum.VALID
      );
      expect(transport.verify).toHaveBeenCalled();
      expect(transport.sendMail).not.toHaveBeenCalled();
    });

    test('says SMTP credentials work only in their region when SES refuses the login', async () => {
      mockTransport({
        sendMail: vi.fn().mockRejectedValue(smtpError(535, '535 Authentication Credentials Invalid', 'EAUTH')),
      });
      const result = await new SESEmailProvider(smtpConfig).verifyCredentials();

      expect(result.status).toBe(VerifyCredentialsStatusEnum.INVALID);
      expect(result.message).toContain('work only in the region they were created in');
      expect(result.message).not.toContain('535');
    });

    test('says which identity is missing when SES refuses an unverified sender', async () => {
      mockTransport({
        sendMail: vi
          .fn()
          .mockRejectedValue(
            smtpError(
              554,
              '554 Message rejected: Email address is not verified. The following identities failed the check in region EU-WEST-1: test@test.com'
            )
          ),
      });
      const result = await new SESEmailProvider(smtpConfig).verifyCredentials();

      expect(result.status).toBe(VerifyCredentialsStatusEnum.INVALID);
      expect(result.message).toBe(
        'test@test.com isn’t a verified identity in SES in eu-west-1. Verify the address or its domain in that region, then check again.'
      );
    });

    test('says sending is paused when SES pauses the configuration set', async () => {
      mockTransport({
        sendMail: vi
          .fn()
          .mockRejectedValue(smtpError(554, '554 Message rejected: Sending paused for this configuration set.')),
      });
      const result = await new SESEmailProvider({
        ...smtpConfig,
        configurationSetName: 'novu-tracking',
      }).verifyCredentials();

      expect(result.status).toBe(VerifyCredentialsStatusEnum.INVALID);
      expect(result.message).toContain('Sending is paused');
    });

    test('treats a temporary SMTP reply as unreachable', async () => {
      mockTransport({ sendMail: vi.fn().mockRejectedValue(smtpError(454, '454 Throttling failure')) });

      expect((await new SESEmailProvider(smtpConfig).verifyCredentials()).status).toBe(
        VerifyCredentialsStatusEnum.UNREACHABLE
      );
    });

    test('rejects a host that isn’t an AWS SMTP endpoint without connecting', async () => {
      const { createTransport } = mockTransport();
      const result = await new SESEmailProvider({ ...smtpConfig, host: '10.0.0.1' }).verifyCredentials();

      expect(result.status).toBe(VerifyCredentialsStatusEnum.INVALID);
      expect(createTransport).not.toHaveBeenCalled();
    });
  });
});
